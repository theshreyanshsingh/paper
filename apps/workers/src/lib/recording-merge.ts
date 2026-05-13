import type { PaperBindings } from '../types';

/**
 * Sentinel `merged_r2_key` value: tells `/v1/internal/recording/full` to stream-concat
 * `recording_parts` on demand instead of reading a stored `full.webm`. We no longer write a
 * merged WebM to R2 — Worker memory is bounded and a 3-hour meeting does not OOM the 128 MB
 * Worker limit. R2 storage cost is also halved (only parts; no full file).
 *
 * Format: `stream:<r2_prefix>` — `r2_prefix` is informational; the streaming endpoint resolves
 * parts via D1 (`recording_parts ORDER BY part_index`).
 */
const STREAM_SENTINEL_PREFIX = 'stream:';

export function streamSentinelForPrefix(r2Prefix: string): string {
  return `${STREAM_SENTINEL_PREFIX}${r2Prefix.replace(/\/$/, '')}`;
}

export function isStreamSentinelKey(key: string | null | undefined): boolean {
  return typeof key === 'string' && key.startsWith(STREAM_SENTINEL_PREFIX);
}

type MergeParams = {
  recordingId: string;
  r2Prefix: string;
  expectedParts: number;
};

/**
 * Marks the recording as "ready for continuous playback" without doing any R2 work. The expensive
 * byte-level concatenation of part WebMs has been removed; playback streams parts on demand via
 * `chainLazyReadableByteStreams` in `internal.ts` `/recording/full`.
 *
 * Idempotent — re-running for an already-marked recording is a no-op. Existing recordings with a
 * real `merged_r2_key` (e.g. `…/full.webm`) keep playing via the legacy R2 GET branch.
 */
export async function mergeAndStoreFullRecording(
  _env: PaperBindings,
  db: D1Database,
  params: MergeParams
): Promise<void> {
  const { recordingId, r2Prefix, expectedParts } = params;
  if (expectedParts <= 0) {
    return;
  }
  const already = await db
    .prepare('SELECT merged_r2_key, merged_at FROM recordings WHERE id = ?1')
    .bind(recordingId)
    .first<{ merged_r2_key: string | null; merged_at: number | null }>();
  if (already?.merged_r2_key && already.merged_at != null) {
    return;
  }
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      'UPDATE recordings SET merged_r2_key = ?1, merged_at = ?2, merge_error = NULL, updated_at = ?2 WHERE id = ?3'
    )
    .bind(streamSentinelForPrefix(r2Prefix), now, recordingId)
    .run();
}

export function scheduleMergeInWaitUntil(
  executionCtx: ExecutionContext | undefined,
  env: PaperBindings,
  db: D1Database,
  params: MergeParams
): void {
  if (!executionCtx) {
    void mergeAndStoreFullRecording(env, db, params).catch((e) => {
      console.error('[recording-merge] inline', params.recordingId, e);
    });
    return;
  }
  executionCtx.waitUntil(
    mergeAndStoreFullRecording(env, db, params).catch((e) => {
      console.error('[recording-merge] waitUntil', params.recordingId, e);
    })
  );
}
