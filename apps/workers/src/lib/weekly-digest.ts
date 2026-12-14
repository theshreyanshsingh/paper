import type { D1PreparedStatement } from '@cloudflare/workers-types';
import {
  effectiveDigestTimeZone,
  weeklyDigestHourPossibleAnywhere,
  weeklyDigestSlotAt,
  weeklyDigestWindow,
  type DomainEvent,
  type WeeklyDigestClaim,
  type WeeklyDigestRecipient,
  type WeeklyDigestSlot,
} from '@paper/shared';
import { lpushDomainEvent } from './enqueue-via-http';
import { signWeeklyDigestUnsubscribeToken, verifyWeeklyDigestUnsubscribeToken } from './weekly-digest-token';
import type { PaperBindings } from '../types';

/**
 * Weekly digest, Worker side. The cron (`runWeeklyDigestTick`, every 10 min) claims one
 * `weekly_digest_sends` row per (user, week) for users whose local time is Saturday 18:00–18:59 and
 * enqueues them for jobs, which calls `claimWeeklyDigest` (lease + data), builds the email (one LLM
 * call) and reports back through `completeWeeklyDigest`.
 */

/**
 * New users claimed per tick; the 18:00 hour has six ticks and a user not claimed in it gets no
 * digest that week. Kept apart from {@link REDRIVES_PER_TICK} so a backlog of rows that could not be
 * enqueued (jobs or the enqueue sidecar down) never starves new claims. Each claim is one INSERT and
 * one UPDATE, sent 50 per D1 batch, so a tick with both budgets full makes about 75 D1 calls plus
 * 8 enqueue requests: well inside the 1,000 per invocation of Workers Paid (every statement stays far
 * under D1's 100 bound parameters).
 */
const CLAIMS_PER_TICK = 1000;
/** Rows enqueued again per tick (failed enqueues, lost jobs). */
const REDRIVES_PER_TICK = 500;
/** Recipients per `weekly.digest.batch` event (jobs fans them out). */
const RECIPIENTS_PER_EVENT = 200;
/**
 * A queued/sending row with no progress for this long is enqueued again (job lost, jobs down).
 * Long enough for a Saturday backlog to drain; a duplicate event is harmless (the claim refuses it).
 */
const STALE_SEC = 60 * 60;
/** Rows still unsent this long after the claim are given up on (marked `failed`). */
const GIVE_UP_SEC = 24 * 60 * 60;
/** Re-drives of rows that did reach the queue (enqueue failures are retried without counting). */
const MAX_REDRIVES = 3;
/** Jobs' exclusive hold on a row while it builds and sends; generous vs. one LLM call + Resend. */
export const WEEKLY_DIGEST_LEASE_SEC = 15 * 60;
/** D1 allows 100 bound parameters per statement. */
const MAX_IN_PARAMS = 80;
/** Meetings listed (with summaries) in one digest; totals still count every meeting. */
const MAX_LISTED_MEETINGS = 50;
const MAX_SUMMARY_CHARS = 20_000;

type Db = NonNullable<PaperBindings['DB']>;
type Enqueue = typeof lpushDomainEvent;

function nowSecFrom(ms: number): number {
  return Math.floor(ms / 1000);
}

function appBaseUrl(env: PaperBindings): string {
  return (env.PAPER_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

/** "Recorded at" used everywhere for the digest window (same expression as the 0029 index). */
const RECORDED_AT = 'COALESCE(r.started_at, r.created_at)';
/** Wall-clock length, else the transcript end (same signals as the web duration label). */
const DURATION_SEC = `CASE
  WHEN r.started_at IS NOT NULL AND r.ended_at IS NOT NULL AND r.ended_at > r.started_at THEN r.ended_at - r.started_at
  ELSE (SELECT MAX(s.end_ms) FROM recording_transcript_segments s WHERE s.recording_id = r.id) / 1000
END`;

/** The recording's owner is still a member of its workspace (removed members get none of its meetings). */
const OWNER_IS_MEMBER = `EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = r.workspace_id AND m.user_id = r.user_id)`;

/**
 * Which of the user's ready recordings in [lookback start, window end) a digest covers; `start` and
 * `week` are the SQL parameters holding the window start and this digest's `week_key`.
 * - The owner must still be a member of the recording's workspace.
 * - Before the window start (the previous week), only once the user has had a digest row before: a
 *   meeting that was still processing when that digest went out is listed the following week.
 * - Never a recording an earlier digest covered: one sent (or possibly sent) whose `meeting_ids`
 *   holds it, or, for rows from before `meeting_ids` existed, whose window holds it.
 */
function digestMeetingFilter(start: string, week: string): string {
  return `${OWNER_IS_MEMBER}
    AND (${RECORDED_AT} >= ${start}
      OR EXISTS (SELECT 1 FROM weekly_digest_sends e WHERE e.user_id = r.user_id AND e.week_key < ${week}))
    AND NOT EXISTS (
      SELECT 1 FROM weekly_digest_sends d
      WHERE d.user_id = r.user_id AND d.week_key < ${week}
        AND (d.status = 'sent' OR (d.status <> 'skipped' AND d.attempts > 0))
        AND (CASE WHEN d.meeting_ids IS NULL
          THEN (${RECORDED_AT} >= d.window_start AND ${RECORDED_AT} < d.window_end)
          ELSE r.id IN (SELECT j.value FROM json_each(d.meeting_ids) j) END))`;
}

/** `week_key` of the digest one week before `weekKey` (both are local Saturday dates). */
function previousWeekKey(weekKey: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(weekKey);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 7)).toISOString().slice(0, 10) : null;
}

/** Start of the previous week's window: how far back a digest looks for meetings that became ready late. */
function lookbackStartSec(weekKey: string, timeZone: string, windowStartSec: number): number {
  const prev = previousWeekKey(weekKey);
  const w = prev ? weeklyDigestWindow(prev, effectiveDigestTimeZone(timeZone)) : null;
  return Math.min(windowStartSec, w?.windowStartSec ?? windowStartSec - 7 * 24 * 60 * 60);
}

async function batchRun(db: Db, stmts: D1PreparedStatement[]): Promise<number[]> {
  const changes: number[] = [];
  for (let i = 0; i < stmts.length; i += 50) {
    const res = await db.batch(stmts.slice(i, i + 50));
    for (const r of res) changes.push(r.meta?.changes ?? 0);
  }
  return changes;
}

/** Rows whose enqueue failed, or whose job never finished: enqueue them again (bounded). */
async function redriveStaleSends(db: Db, now: number, limit: number): Promise<WeeklyDigestRecipient[]> {
  await db
    .prepare(
      `UPDATE weekly_digest_sends SET status = 'failed', lease_until = NULL, last_error = COALESCE(last_error, 'expired'), updated_at = ?1
       WHERE status IN ('queued', 'sending') AND created_at < ?2`
    )
    .bind(now, now - GIVE_UP_SEC)
    .run();
  const rows = await db
    .prepare(
      `SELECT user_id, week_key, updated_at FROM weekly_digest_sends
       WHERE status IN ('queued', 'sending')
         AND redrives < ?1
         AND (enqueued_at IS NULL OR updated_at < ?2)
         AND (status = 'queued' OR COALESCE(lease_until, 0) < ?3)
       ORDER BY updated_at ASC
       LIMIT ?4`
    )
    .bind(MAX_REDRIVES, now - STALE_SEC, now, limit)
    .all<{ user_id: string; week_key: string; updated_at: number }>();
  const candidates = rows.results ?? [];
  if (candidates.length === 0) return [];
  // Optimistic claim on `updated_at` so overlapping ticks cannot both re-drive a row. Only rows
  // that already reached the queue use up a re-drive.
  const changes = await batchRun(
    db,
    candidates.map((r) =>
      db
        .prepare(
          `UPDATE weekly_digest_sends
           SET updated_at = ?1, redrives = redrives + CASE WHEN enqueued_at IS NULL THEN 0 ELSE 1 END
           WHERE user_id = ?2 AND week_key = ?3 AND updated_at = ?4 AND status IN ('queued', 'sending')`
        )
        .bind(now, r.user_id, r.week_key, r.updated_at)
    )
  );
  return candidates.filter((_, i) => changes[i] === 1).map((r) => ({ userId: r.user_id, weekKey: r.week_key }));
}

/**
 * Timezones whose local time is Saturday 18:xx now, grouped by identical window. Users with no
 * stored timezone (or one `Intl` no longer accepts) are scheduled as UTC.
 */
async function dueSlots(db: Db, nowMs: number): Promise<Array<{ slot: WeeklyDigestSlot; storedValues: string[] }>> {
  const res = await db
    .prepare('SELECT DISTINCT timezone FROM user_preferences WHERE timezone IS NOT NULL')
    .all<{ timezone: string }>();
  // 'UTC' stands for NULL / missing preferences rows (see COALESCE in the candidate query).
  const stored = new Set<string>(['UTC', ...(res.results ?? []).map((r) => r.timezone)]);
  const groups = new Map<string, { slot: WeeklyDigestSlot; storedValues: string[] }>();
  for (const value of stored) {
    const slot = weeklyDigestSlotAt(nowMs, effectiveDigestTimeZone(value));
    if (!slot) continue;
    const key = `${slot.weekKey}|${slot.windowStartSec}|${slot.windowEndSec}`;
    const g = groups.get(key);
    if (g) g.storedValues.push(value);
    else groups.set(key, { slot, storedValues: [value] });
  }
  return [...groups.values()];
}

/**
 * Users due in `slot` with a recording the digest would list (see {@link digestMeetingFilter}),
 * opted in, not yet claimed for the week.
 */
async function claimDueUsers(
  db: Db,
  slot: WeeklyDigestSlot,
  storedValues: string[],
  now: number,
  limit: number
): Promise<WeeklyDigestRecipient[]> {
  const out: WeeklyDigestRecipient[] = [];
  const lookbackStart = lookbackStartSec(slot.weekKey, slot.timeZone, slot.windowStartSec);
  for (let i = 0; i < storedValues.length && out.length < limit; i += MAX_IN_PARAMS) {
    const chunk = storedValues.slice(i, i + MAX_IN_PARAMS);
    const placeholders = chunk.map((_, j) => `?${j + 6}`).join(', ');
    const candidates = await db
      .prepare(
        `SELECT r.user_id AS user_id, MAX(COALESCE(p.timezone, 'UTC')) AS tz
         FROM recordings r
         LEFT JOIN user_preferences p ON p.user_id = r.user_id
         WHERE r.status = 'ready'
           AND ${RECORDED_AT} >= ?1 AND ${RECORDED_AT} < ?3
           AND COALESCE(p.weekly_digest_enabled, 1) = 1
           AND COALESCE(p.timezone, 'UTC') IN (${placeholders})
           AND NOT EXISTS (SELECT 1 FROM weekly_digest_sends s WHERE s.user_id = r.user_id AND s.week_key = ?4)
           AND ${digestMeetingFilter('?2', '?4')}
         GROUP BY r.user_id
         LIMIT ?5`
      )
      .bind(lookbackStart, slot.windowStartSec, slot.windowEndSec, slot.weekKey, limit - out.length, ...chunk)
      .all<{ user_id: string; tz: string }>();
    const rows = candidates.results ?? [];
    if (rows.length === 0) continue;
    const changes = await batchRun(
      db,
      rows.map((r) =>
        db
          .prepare(
            `INSERT INTO weekly_digest_sends (user_id, week_key, timezone, window_start, window_end, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'queued', ?6, ?6)
             ON CONFLICT (user_id, week_key) DO NOTHING`
          )
          .bind(r.user_id, slot.weekKey, effectiveDigestTimeZone(r.tz), slot.windowStartSec, slot.windowEndSec, now)
      )
    );
    rows.forEach((r, j) => {
      if (changes[j] === 1) out.push({ userId: r.user_id, weekKey: slot.weekKey });
    });
  }
  return out;
}

export type WeeklyDigestTickResult = { claimed: number; redriven: number; enqueued: number; enqueueFailed: number };

/**
 * Cron entry point. Each tick: give up on rows older than a day, re-drive stale rows (up to
 * `REDRIVES_PER_TICK`), then (only around Saturdays) claim up to `CLAIMS_PER_TICK` users whose local
 * time is Saturday 18:00–18:59; the two budgets are separate, so re-drives never starve claims.
 * Claimed rows are enqueued as `weekly.digest.batch` events; a failed enqueue leaves `enqueued_at`
 * NULL so the next tick retries it.
 */
export async function runWeeklyDigestTick(
  env: PaperBindings,
  opts: { nowMs?: number; enqueue?: Enqueue; claimsPerTick?: number; redrivesPerTick?: number } = {}
): Promise<WeeklyDigestTickResult> {
  const result: WeeklyDigestTickResult = { claimed: 0, redriven: 0, enqueued: 0, enqueueFailed: 0 };
  const db = env.DB;
  if (!db) return result;
  const nowMs = opts.nowMs ?? Date.now();
  const now = nowSecFrom(nowMs);
  const enqueue = opts.enqueue ?? lpushDomainEvent;

  const recipients = await redriveStaleSends(db, now, opts.redrivesPerTick ?? REDRIVES_PER_TICK);
  result.redriven = recipients.length;

  if (weeklyDigestHourPossibleAnywhere(nowMs)) {
    let budget = opts.claimsPerTick ?? CLAIMS_PER_TICK;
    for (const { slot, storedValues } of await dueSlots(db, nowMs)) {
      if (budget <= 0) break;
      const claimed = await claimDueUsers(db, slot, storedValues, now, budget);
      recipients.push(...claimed);
      result.claimed += claimed.length;
      budget -= claimed.length;
    }
  }

  for (let i = 0; i < recipients.length; i += RECIPIENTS_PER_EVENT) {
    const chunk = recipients.slice(i, i + RECIPIENTS_PER_EVENT);
    const ev: DomainEvent = {
      type: 'weekly.digest.batch',
      recipients: chunk,
      idempotencyKey: `weekly-digest-batch-${now}-${i / RECIPIENTS_PER_EVENT}`,
      occurredAt: new Date(nowMs).toISOString(),
    };
    const q = await enqueue(env, ev).catch((e: unknown) => ({
      ok: false,
      configured: true,
      error: e instanceof Error ? e.message : String(e),
    }));
    if (!q.ok) {
      result.enqueueFailed += chunk.length;
      console.warn('[weekly-digest] enqueue failed; will retry next tick', q.error);
      continue;
    }
    await batchRun(
      db,
      chunk.map((r) =>
        db
          .prepare('UPDATE weekly_digest_sends SET enqueued_at = ?1, updated_at = ?1 WHERE user_id = ?2 AND week_key = ?3')
          .bind(now, r.userId, r.weekKey)
      )
    );
    result.enqueued += chunk.length;
  }
  if (recipients.length > 0) {
    console.log('[weekly-digest] tick', result);
  }
  return result;
}

type SendRow = {
  user_id: string;
  week_key: string;
  timezone: string;
  window_start: number;
  window_end: number;
  status: string;
  lease_until: number | null;
  meeting_ids: string | null;
};

/** Stored `meeting_ids` (a JSON array of recording ids); null when unset or unreadable. */
function parseMeetingIds(raw: string | null): string[] | null {
  if (raw == null) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

async function finishRow(
  db: Db,
  key: WeeklyDigestRecipient,
  status: 'skipped' | 'failed',
  reason: string,
  now: number
): Promise<void> {
  await db
    .prepare(
      `UPDATE weekly_digest_sends SET status = ?1, last_error = ?2, lease_until = NULL, updated_at = ?3
       WHERE user_id = ?4 AND week_key = ?5 AND status IN ('queued', 'sending')`
    )
    .bind(status, reason.slice(0, 500), now, key.userId, key.weekKey)
    .run();
}

/**
 * Jobs: take the send lease for (user, week) and load what the email needs. Only one caller holds
 * the lease at a time; `done` means the week is already sent/skipped/failed, `busy` means another
 * job holds a live lease (retry after it).
 */
export async function claimWeeklyDigest(
  env: PaperBindings,
  key: WeeklyDigestRecipient,
  nowMs = Date.now()
): Promise<WeeklyDigestClaim> {
  const db = env.DB;
  const secret = env.PAPER_INTERNAL_SECRET;
  if (!db || !secret) throw new Error('D1 and PAPER_INTERNAL_SECRET are required');
  const now = nowSecFrom(nowMs);
  const leaseUntil = now + WEEKLY_DIGEST_LEASE_SEC;

  const took = await db
    .prepare(
      `UPDATE weekly_digest_sends
       SET status = 'sending', lease_until = ?1, attempts = attempts + 1, updated_at = ?2
       WHERE user_id = ?3 AND week_key = ?4
         AND (status = 'queued' OR (status = 'sending' AND COALESCE(lease_until, 0) < ?2))`
    )
    .bind(leaseUntil, now, key.userId, key.weekKey)
    .run();
  const row = await db
    .prepare(
      'SELECT user_id, week_key, timezone, window_start, window_end, status, lease_until, meeting_ids FROM weekly_digest_sends WHERE user_id = ?1 AND week_key = ?2'
    )
    .bind(key.userId, key.weekKey)
    .first<SendRow>();
  if (!row) return { state: 'skipped', reason: 'not_claimed' };
  if ((took.meta?.changes ?? 0) < 1) {
    if (row.status === 'sending') {
      return { state: 'busy', retryAfterSec: Math.max(30, (row.lease_until ?? now) - now) };
    }
    return { state: 'done', status: row.status };
  }

  const pref = await db
    .prepare('SELECT weekly_digest_enabled FROM user_preferences WHERE user_id = ?1')
    .bind(key.userId)
    .first<{ weekly_digest_enabled: number }>();
  if (pref && pref.weekly_digest_enabled === 0) {
    await finishRow(db, key, 'skipped', 'opted_out', now);
    return { state: 'skipped', reason: 'opted_out' };
  }
  const user = await db
    .prepare('SELECT email, name FROM users WHERE id = ?1')
    .bind(key.userId)
    .first<{ email: string; name: string | null }>();
  if (!user?.email) {
    await finishRow(db, key, 'skipped', 'no_user', now);
    return { state: 'skipped', reason: 'no_user' };
  }

  // If the user moved timezone since the last digest, start where that one ended: later (moved
  // east) so no meeting is listed twice, or earlier (moved west, last week's digest) so none is
  // skipped.
  const prev = await db
    .prepare(
      "SELECT week_key, window_end FROM weekly_digest_sends WHERE user_id = ?1 AND status = 'sent' AND week_key < ?2 ORDER BY window_end DESC LIMIT 1"
    )
    .bind(key.userId, key.weekKey)
    .first<{ week_key: string; window_end: number }>();
  const prevEnd = prev?.window_end ?? null;
  const windowStart =
    prevEnd != null &&
    ((prevEnd > row.window_start && prevEnd < row.window_end) ||
      (prevEnd < row.window_start && prev?.week_key === previousWeekKey(key.weekKey)))
      ? prevEnd
      : row.window_start;
  const windowEnd = row.window_end;

  // The meetings this digest covers are fixed on the first claim and stored, so a retry (which
  // re-sends the cached email) lists the same ones, and next week can tell which of last week's
  // meetings were not ready in time and list them then.
  let meetingIds = parseMeetingIds(row.meeting_ids);
  if (meetingIds === null) {
    const picked = await db
      .prepare(
        `SELECT r.id FROM recordings r
         WHERE r.user_id = ?1 AND r.status = 'ready'
           AND ${RECORDED_AT} >= ?2 AND ${RECORDED_AT} < ?4
           AND ${digestMeetingFilter('?3', '?5')}
         ORDER BY ${RECORDED_AT} ASC, r.id ASC`
      )
      .bind(key.userId, lookbackStartSec(key.weekKey, row.timezone, windowStart), windowStart, windowEnd, key.weekKey)
      .all<{ id: string }>();
    meetingIds = (picked.results ?? []).map((r) => r.id);
    await db
      .prepare('UPDATE weekly_digest_sends SET meeting_ids = ?1 WHERE user_id = ?2 AND week_key = ?3')
      .bind(JSON.stringify(meetingIds), key.userId, key.weekKey)
      .run();
  }

  // Re-checked on every claim: still ready, and the user still a member of the meeting's workspace.
  const where = `r.user_id = ?1 AND r.id IN (SELECT value FROM json_each(?2)) AND r.status = 'ready' AND ${OWNER_IS_MEMBER}`;
  const idsJson = JSON.stringify(meetingIds);
  const totals = await db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(${DURATION_SEC}), 0) AS total_sec FROM recordings r WHERE ${where}`)
    .bind(key.userId, idsJson)
    .first<{ n: number; total_sec: number }>();
  const count = Number(totals?.n ?? 0);
  if (count === 0) {
    await finishRow(db, key, 'skipped', 'no_meetings', now);
    return { state: 'skipped', reason: 'no_meetings' };
  }
  const list = await db
    .prepare(
      `SELECT r.id, r.workspace_id, r.title, r.source_tab_title, ${RECORDED_AT} AS recorded_at, ${DURATION_SEC} AS duration_sec,
         substr(COALESCE(NULLIF(TRIM(r.summary_markdown), ''), r.ai_summary_markdown), 1, ?3) AS summary
       FROM recordings r
       WHERE ${where}
       ORDER BY recorded_at ASC, r.id ASC
       LIMIT ?4`
    )
    .bind(key.userId, idsJson, MAX_SUMMARY_CHARS, MAX_LISTED_MEETINGS)
    .all<{
      id: string;
      workspace_id: string;
      title: string | null;
      source_tab_title: string | null;
      recorded_at: number;
      duration_sec: number | null;
      summary: string | null;
    }>();
  const home = await db
    .prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?1 ORDER BY created_at LIMIT 1')
    .bind(key.userId)
    .first<{ workspace_id: string }>();

  const app = appBaseUrl(env);
  const token = await signWeeklyDigestUnsubscribeToken(secret, key.userId);
  const q = `u=${encodeURIComponent(key.userId)}&t=${encodeURIComponent(token)}`;
  return {
    state: 'ok',
    leaseUntil,
    digest: {
      userId: key.userId,
      weekKey: key.weekKey,
      timeZone: row.timezone,
      windowStartSec: windowStart,
      windowEndSec: windowEnd,
      user: { email: user.email, name: user.name },
      totals: { meetings: count, durationSec: Math.max(0, Math.round(Number(totals?.total_sec ?? 0))) },
      meetings: (list.results ?? []).map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        title: r.title?.trim() || r.source_tab_title?.trim() || 'Untitled meeting',
        recordedAt: r.recorded_at,
        durationSec: r.duration_sec != null && r.duration_sec > 0 ? Math.round(r.duration_sec) : null,
        url: `${app}/w/${encodeURIComponent(r.workspace_id)}/recordings/${encodeURIComponent(r.id)}`,
        summaryMarkdown: r.summary?.trim() ? r.summary : null,
      })),
      appUrl: app,
      settingsUrl: home
        ? `${app}/w/${encodeURIComponent(home.workspace_id)}/settings?section=notifications`
        : `${app}/dashboard`,
      unsubscribeUrl: `${app}/unsubscribe/weekly-digest?${q}`,
      oneClickUnsubscribeUrl: `${app}/api/email/unsubscribe/weekly-digest?${q}`,
    },
  };
}

export type WeeklyDigestOutcome = 'sent' | 'skipped' | 'failed' | 'released';

/**
 * Jobs: report how a claimed send ended. `released` hands the row back (retryable failure) so the
 * job's retry can claim it again without waiting for the lease to expire.
 */
export async function completeWeeklyDigest(
  env: PaperBindings,
  input: WeeklyDigestRecipient & { outcome: WeeklyDigestOutcome; resendMessageId?: string; error?: string },
  nowMs = Date.now()
): Promise<{ updated: boolean }> {
  const db = env.DB;
  if (!db) throw new Error('D1 not bound');
  const now = nowSecFrom(nowMs);
  const err = input.error ? input.error.slice(0, 500) : null;
  let stmt: D1PreparedStatement;
  if (input.outcome === 'sent') {
    stmt = db
      .prepare(
        `UPDATE weekly_digest_sends SET status = 'sent', sent_at = ?1, resend_message_id = ?2, lease_until = NULL, last_error = NULL, updated_at = ?1
         WHERE user_id = ?3 AND week_key = ?4 AND status != 'sent'`
      )
      .bind(now, input.resendMessageId ?? null, input.userId, input.weekKey);
  } else if (input.outcome === 'released') {
    stmt = db
      .prepare(
        `UPDATE weekly_digest_sends SET status = 'queued', lease_until = NULL, last_error = ?1, updated_at = ?2
         WHERE user_id = ?3 AND week_key = ?4 AND status = 'sending'`
      )
      .bind(err, now, input.userId, input.weekKey);
  } else {
    stmt = db
      .prepare(
        `UPDATE weekly_digest_sends SET status = ?1, lease_until = NULL, last_error = ?2, updated_at = ?3
         WHERE user_id = ?4 AND week_key = ?5 AND status IN ('queued', 'sending')`
      )
      .bind(input.outcome, err, now, input.userId, input.weekKey);
  }
  const r = await stmt.run();
  return { updated: (r.meta?.changes ?? 0) > 0 };
}

/** Signed one-click unsubscribe (no login): turn the weekly digest off for `userId`. */
export async function unsubscribeWeeklyDigest(
  env: PaperBindings,
  input: { userId: string; token: string },
  nowMs = Date.now()
): Promise<{ ok: true } | { ok: false; error: 'invalid_token' }> {
  const db = env.DB;
  const secret = env.PAPER_INTERNAL_SECRET;
  if (!db || !secret) throw new Error('D1 and PAPER_INTERNAL_SECRET are required');
  if (!(await verifyWeeklyDigestUnsubscribeToken(secret, input.userId, input.token))) {
    return { ok: false, error: 'invalid_token' };
  }
  const user = await db.prepare('SELECT id FROM users WHERE id = ?1').bind(input.userId).first<{ id: string }>();
  if (!user) return { ok: true }; // account gone: nothing left to send to
  const now = nowSecFrom(nowMs);
  await db.batch([
    db
      .prepare(
        `INSERT INTO user_preferences (user_id, weekly_digest_enabled, updated_at) VALUES (?1, 0, ?2)
         ON CONFLICT(user_id) DO UPDATE SET weekly_digest_enabled = 0, updated_at = excluded.updated_at`
      )
      .bind(input.userId, now),
    db
      .prepare(
        `UPDATE weekly_digest_sends SET status = 'skipped', last_error = 'opted_out', updated_at = ?1
         WHERE user_id = ?2 AND status = 'queued'`
      )
      .bind(now, input.userId),
  ]);
  return { ok: true };
}
