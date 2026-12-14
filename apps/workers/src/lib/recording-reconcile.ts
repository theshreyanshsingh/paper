import { recordingTranscriptionRequestedSchema } from '@paper/shared';
import { lpushDomainEvent } from './enqueue-via-http';
import type { PaperBindings } from '../types';

/** No part for this long while `uploading` ⇒ the extension went away (crash, browser closed). */
const STALE_UPLOADING_SEC = 2 * 60 * 60;
/** `processing` without progress for this long ⇒ the STT job was lost or keeps failing. */
const STALE_PROCESSING_SEC = 30 * 60;
const MAX_STT_REDRIVES = 3;
const BATCH = 25;

type Row = {
  id: string;
  workspace_id: string;
  r2_prefix: string | null;
  uploaded_parts: number;
  expected_parts: number | null;
  started_at: number | null;
  ended_at: number | null;
  updated_at: number;
  stt_attempts: number;
};

async function enqueueMerge(env: PaperBindings, r: Row, parts: number, now: number): Promise<boolean> {
  if (!r.r2_prefix) return false;
  const wall =
    r.started_at != null && r.ended_at != null && r.ended_at > r.started_at ? r.ended_at - r.started_at : undefined;
  const ev = recordingTranscriptionRequestedSchema.safeParse({
    type: 'recording.transcription.requested',
    workspaceId: r.workspace_id,
    recordingId: r.id,
    r2Prefix: r.r2_prefix,
    idempotencyKey: `rec-tx-${r.id}-reconcile-${now}`,
    occurredAt: new Date().toISOString(),
    expectedParts: parts,
    ...(wall != null ? { recordingWallClockSec: wall } : {}),
  });
  if (!ev.success) return false;
  const q = await lpushDomainEvent(env, ev.data);
  return q.ok;
}

/**
 * Scheduled (cron) safety net for the recording pipeline:
 * 1. `uploading` with no new part for 2h: the extension died. Finalize with the parts we have
 *    (or fail the row if nothing was uploaded).
 * 2. `processing` with no progress for 30 min: the STT job was lost (queue down, jobs crash).
 *    Re-enqueue up to 3 times, then mark `failed` so the UI offers Regenerate.
 */
export async function reconcileRecordings(env: PaperBindings): Promise<void> {
  if (!env.DB) return;
  const now = Math.floor(Date.now() / 1000);

  const staleUploads = await env.DB.prepare(
    `SELECT id, workspace_id, r2_prefix, uploaded_parts, expected_parts, started_at, ended_at, updated_at, stt_attempts
     FROM recordings WHERE status = 'uploading' AND updated_at < ?1 ORDER BY updated_at ASC LIMIT ?2`
  )
    .bind(now - STALE_UPLOADING_SEC, BATCH)
    .all<Row>();
  for (const r of staleUploads.results ?? []) {
    if (r.uploaded_parts < 1 || !r.r2_prefix) {
      await env.DB.prepare(
        "UPDATE recordings SET status = 'failed', merge_error = ?1, ended_at = COALESCE(ended_at, updated_at), updated_at = ?2 WHERE id = ?3 AND status = 'uploading'"
      )
        .bind('No audio reached Paper before the recorder stopped.', now, r.id)
        .run();
      continue;
    }
    const claimed = await env.DB.prepare(
      "UPDATE recordings SET status = 'processing', expected_parts = ?1, ended_at = COALESCE(ended_at, updated_at), updated_at = ?2, stt_attempts = 0, merge_error = NULL WHERE id = ?3 AND status = 'uploading'"
    )
      .bind(r.uploaded_parts, now, r.id)
      .run();
    if ((claimed.meta?.changes ?? 0) < 1) continue;
    const ok = await enqueueMerge(env, { ...r, ended_at: r.ended_at ?? r.updated_at }, r.uploaded_parts, now);
    console.warn('[reconcile] auto-finalized abandoned upload', r.id, 'parts', r.uploaded_parts, 'enqueued', ok);
  }

  const stuck = await env.DB.prepare(
    `SELECT id, workspace_id, r2_prefix, uploaded_parts, expected_parts, started_at, ended_at, updated_at, stt_attempts
     FROM recordings WHERE status = 'processing' AND updated_at < ?1 ORDER BY updated_at ASC LIMIT ?2`
  )
    .bind(now - STALE_PROCESSING_SEC, BATCH)
    .all<Row>();
  for (const r of stuck.results ?? []) {
    if (r.stt_attempts >= MAX_STT_REDRIVES) {
      await env.DB.prepare(
        "UPDATE recordings SET status = 'failed', merge_error = COALESCE(merge_error, ?1), updated_at = ?2 WHERE id = ?3 AND status = 'processing'"
      )
        .bind('Transcription did not complete after several attempts.', now, r.id)
        .run();
      console.warn('[reconcile] marked failed after redrives', r.id);
      continue;
    }
    const claimed = await env.DB.prepare(
      "UPDATE recordings SET stt_attempts = stt_attempts + 1, updated_at = ?1 WHERE id = ?2 AND status = 'processing' AND updated_at = ?3"
    )
      .bind(now, r.id, r.updated_at)
      .run();
    if ((claimed.meta?.changes ?? 0) < 1) continue;
    const parts = Math.max(r.expected_parts ?? 0, r.uploaded_parts);
    const ok = await enqueueMerge(env, r, parts, now);
    if (!ok) {
      await env.DB.prepare('UPDATE recordings SET merge_error = ?1 WHERE id = ?2')
        .bind('Transcription queue unreachable; will retry.', r.id)
        .run();
    }
    console.warn('[reconcile] re-drove stuck STT', r.id, 'attempt', r.stt_attempts + 1, 'enqueued', ok);
  }
}
