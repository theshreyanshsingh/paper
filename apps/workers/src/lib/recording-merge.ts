import { chainReadableByteStreams } from './r2-stream-chain';
import { getR2Object, hasWritableR2Storage, putR2Object, r2S3ApiConfigured } from './r2-put';
import type { PaperBindings } from '../types';

const FULL_WEBM_SUFFIX = 'full.webm';

export function fullRecordingR2Key(r2Prefix: string): string {
  return `${r2Prefix.replace(/\/$/, '')}/${FULL_WEBM_SUFFIX}`;
}

type MergeParams = {
  recordingId: string;
  r2Prefix: string;
  expectedParts: number;
};

/**
 * Concatenates uploaded part WebMs (same order as extension part indices) and stores one file in R2
 * for browser playback. Idempotent: skips if `merged_r2_key` is already set for this key.
 * Runs in `executionCtx.waitUntil` after finalize; errors are written to D1 `merge_error`.
 */
export async function mergeAndStoreFullRecording(
  env: PaperBindings,
  db: D1Database,
  params: MergeParams
): Promise<void> {
  if (!hasWritableR2Storage(env)) {
    return;
  }
  const { recordingId, r2Prefix, expectedParts } = params;
  if (expectedParts <= 0) {
    return;
  }
  const mergedKey = fullRecordingR2Key(r2Prefix);
  const now = Math.floor(Date.now() / 1000);

  const already = await db
    .prepare('SELECT merged_r2_key, merged_at FROM recordings WHERE id = ?1')
    .bind(recordingId)
    .first<{ merged_r2_key: string | null; merged_at: number | null }>();
  if (already?.merged_r2_key === mergedKey && already.merged_at != null) {
    return;
  }

  const rows = await db
    .prepare(
      `SELECT r2_key, part_index FROM recording_parts
       WHERE recording_id = ?1 AND upload_status = 'uploaded'
       ORDER BY part_index ASC`
    )
    .bind(recordingId)
    .all<{ r2_key: string; part_index: number }>();
  const list = rows.results ?? [];
  if (list.length !== expectedParts) {
    const msg = `part count mismatch: have ${list.length}, expected ${expectedParts}`;
    await db
      .prepare('UPDATE recordings SET merge_error = ?1, updated_at = ?2 WHERE id = ?3')
      .bind(msg, now, recordingId)
      .run();
    console.error('[recording-merge]', recordingId, msg);
    return;
  }
  for (let i = 0; i < list.length; i++) {
    if (list[i]!.part_index !== i) {
      const msg = `missing part index ${i} in recording_parts`;
      await db
        .prepare('UPDATE recordings SET merge_error = ?1, updated_at = ?2 WHERE id = ?3')
        .bind(msg, now, recordingId)
        .run();
      console.error('[recording-merge]', recordingId, msg);
      return;
    }
  }

  try {
    if (r2S3ApiConfigured(env)) {
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (const row of list) {
        const obj = await getR2Object(env, row.r2_key);
        if (!obj?.body) {
          const msg = `R2 get failed for part key ${row.r2_key}`;
          await db
            .prepare('UPDATE recordings SET merge_error = ?1, updated_at = ?2 WHERE id = ?3')
            .bind(msg, now, recordingId)
            .run();
          console.error('[recording-merge]', recordingId, msg);
          return;
        }
        const ab = await new Response(obj.body).arrayBuffer();
        const u8 = new Uint8Array(ab);
        chunks.push(u8);
        total += u8.byteLength;
      }
      const merged = new Uint8Array(total);
      let off = 0;
      for (const u8 of chunks) {
        merged.set(u8, off);
        off += u8.byteLength;
      }
      await putR2Object(env, mergedKey, merged, { contentType: 'video/webm' });
    } else {
      const bodyStreams: ReadableStream<Uint8Array>[] = [];
      for (const row of list) {
        const obj = await getR2Object(env, row.r2_key);
        if (!obj?.body) {
          const msg = `R2 get failed for part key ${row.r2_key}`;
          await db
            .prepare('UPDATE recordings SET merge_error = ?1, updated_at = ?2 WHERE id = ?3')
            .bind(msg, now, recordingId)
            .run();
          console.error('[recording-merge]', recordingId, msg);
          return;
        }
        bodyStreams.push(obj.body);
      }
      const out = chainReadableByteStreams(bodyStreams);
      await putR2Object(env, mergedKey, out, { contentType: 'video/webm' });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db
      .prepare('UPDATE recordings SET merge_error = ?1, updated_at = ?2 WHERE id = ?3')
      .bind(msg.slice(0, 2_000), now, recordingId)
      .run();
    console.error('[recording-merge]', recordingId, e);
    return;
  }

  const done = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      'UPDATE recordings SET merged_r2_key = ?1, merged_at = ?2, merge_error = NULL, updated_at = ?2 WHERE id = ?3'
    )
    .bind(mergedKey, done, recordingId)
    .run();
}

export function scheduleMergeInWaitUntil(
  executionCtx: ExecutionContext | undefined,
  env: PaperBindings,
  db: D1Database,
  params: MergeParams
): void {
  if (!executionCtx) {
    return;
  }
  executionCtx.waitUntil(
    mergeAndStoreFullRecording(env, db, params).catch((e) => {
      console.error('[recording-merge] waitUntil', params.recordingId, e);
    })
  );
}
