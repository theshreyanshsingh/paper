import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { deleteR2Keys, hasWritableR2Storage, listR2Keys } from './r2-put';
import { isStreamSentinelKey } from './recording-merge';
import type { PaperBindings } from '../types';

/** Prefixes handled per cron run (each may need several list + delete round-trips). */
const PREFIXES_PER_RUN = 20;
/** List pages (≤1000 keys each) per prefix per run; the rest continues next run. */
const PAGES_PER_PREFIX_PER_RUN = 5;
/**
 * Keep re-checking an emptied prefix for this long: a part PUT that read the row just before the
 * delete can still land its object afterwards.
 */
const EMPTY_PREFIX_GRACE_SEC = 15 * 60;
const MAX_BACKOFF_SEC = 6 * 60 * 60;

/** Only clean up prefixes that clearly name one object tree (`recordings/<ws>/<id>/…`), never a bucket root. */
function safeCleanupPrefix(raw: string | null | undefined, asDirectory: boolean): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^\/+/, '');
  if (!trimmed || isStreamSentinelKey(trimmed)) return null;
  const base = trimmed.replace(/\/+$/, '');
  if (base.split('/').filter(Boolean).length < 3) return null;
  return asDirectory ? `${base}/` : base;
}

/**
 * Prefixes to purge for a deleted recording: its `r2_prefix` directory plus any stored object key
 * (merged, browser-speech, parts) that lives outside it.
 */
export function r2CleanupPrefixesForRecording(
  rec: {
    r2_prefix: string | null;
    merged_r2_key: string | null;
    browser_speech_r2_key: string | null;
  },
  partKeys: string[] = []
): string[] {
  const out = new Set<string>();
  const dir = safeCleanupPrefix(rec.r2_prefix, true);
  if (dir) out.add(dir);
  for (const key of [rec.merged_r2_key, rec.browser_speech_r2_key, ...partKeys]) {
    const k = safeCleanupPrefix(key, false);
    if (k && !(dir && k.startsWith(dir))) out.add(k);
  }
  return [...out];
}

/** Statement to record `prefix` in the outbox; run it in the same `DB.batch` as the row delete. */
export function enqueueR2PrefixDeleteStmt(db: D1Database, prefix: string, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO pending_r2_deletes (prefix, created_at, attempts, next_attempt_at)
       VALUES (?1, ?2, 0, 0)
       ON CONFLICT(prefix) DO UPDATE SET next_attempt_at = 0`
    )
    .bind(prefix, now);
}

type PendingRow = { prefix: string; created_at: number; attempts: number };

/**
 * Drains the R2 delete outbox: lists each prefix and bulk-deletes its objects. A row is removed
 * only once its prefix lists empty (after the grace window); failures back off and retry forever.
 * `onlyPrefixes` limits the pass to rows just written by a delete request (immediate best effort).
 */
export async function processPendingR2Deletes(env: PaperBindings, onlyPrefixes?: string[]): Promise<void> {
  if (!env.DB || !hasWritableR2Storage(env)) return;
  const now = Math.floor(Date.now() / 1000);
  let rows: PendingRow[] = [];
  if (onlyPrefixes) {
    // D1 allows at most 100 bound parameters per query.
    for (let i = 0; i < onlyPrefixes.length; i += 50) {
      const chunk = onlyPrefixes.slice(i, i + 50);
      const placeholders = chunk.map((_, j) => `?${j + 1}`).join(', ');
      const res = await env.DB.prepare(
        `SELECT prefix, created_at, attempts FROM pending_r2_deletes WHERE prefix IN (${placeholders})`
      )
        .bind(...chunk)
        .all<PendingRow>();
      rows.push(...(res.results ?? []));
    }
  } else {
    const res = await env.DB.prepare(
      `SELECT prefix, created_at, attempts FROM pending_r2_deletes
       WHERE next_attempt_at <= ?1 ORDER BY next_attempt_at ASC LIMIT ?2`
    )
      .bind(now, PREFIXES_PER_RUN)
      .all<PendingRow>();
    rows = res.results ?? [];
  }

  for (const row of rows) {
    try {
      let cursor: string | undefined;
      let pages = 0;
      let sawKeys = false;
      do {
        const page = await listR2Keys(env, row.prefix, cursor);
        if (page.keys.length > 0) {
          sawKeys = true;
          await deleteR2Keys(env, page.keys);
        }
        cursor = page.cursor;
        pages += 1;
      } while (cursor && pages < PAGES_PER_PREFIX_PER_RUN);

      if (cursor || sawKeys) {
        // More objects remain (or we just deleted some): confirm emptiness on the next run.
        await env.DB.prepare('UPDATE pending_r2_deletes SET next_attempt_at = ?1, last_error = NULL WHERE prefix = ?2')
          .bind(now, row.prefix)
          .run();
        continue;
      }
      if (now - row.created_at < EMPTY_PREFIX_GRACE_SEC) {
        await env.DB.prepare('UPDATE pending_r2_deletes SET next_attempt_at = ?1, last_error = NULL WHERE prefix = ?2')
          .bind(row.created_at + EMPTY_PREFIX_GRACE_SEC, row.prefix)
          .run();
        continue;
      }
      await env.DB.prepare('DELETE FROM pending_r2_deletes WHERE prefix = ?1').bind(row.prefix).run();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const backoff = Math.min(MAX_BACKOFF_SEC, 60 * 2 ** Math.min(row.attempts, 12));
      await env.DB.prepare(
        'UPDATE pending_r2_deletes SET attempts = attempts + 1, last_error = ?1, next_attempt_at = ?2 WHERE prefix = ?3'
      )
        .bind(msg.slice(0, 500), now + backoff, row.prefix)
        .run();
      console.warn('[r2-cleanup] prefix delete failed; will retry', row.prefix, msg);
    }
  }
}
