import { recordingTranscriptionRequestedSchema } from '@paper/shared';
import { lpushDomainEvent } from './enqueue-via-http';
import type { PaperBindings } from '../types';

/** No part for this long while `uploading` ⇒ the extension went away (crash, browser closed). */
const STALE_UPLOADING_SEC = 2 * 60 * 60;
/**
 * Same for recorders that send a heartbeat (extension 1.2.0+, `client_seen_at` set): they upload a
 * part every 20 s and a heartbeat every 30 s, paused or not, so this much silence means the browser
 * quit, crashed or went to sleep. Parts that arrive later re-run the merge.
 */
const STALE_LIVE_RECORDER_SEC = 3 * 60;
/** Re-drive a finalize whose enqueue failed (jobs unreachable) this soon, not after 30 min. */
const QUEUE_RETRY_SEC = 60;
const QUEUE_UNREACHABLE = 'Transcription queue unreachable; will retry.';
/** `processing` without progress for this long ⇒ the STT job was lost or keeps failing. */
const STALE_PROCESSING_SEC = 30 * 60;
const MAX_STT_REDRIVES = 3;
/**
 * While the jobs service is unreachable a re-drive does not count as an attempt (the job never
 * ran), so recordings wait out an outage instead of failing. Give up only after this long.
 */
const MAX_QUEUE_OUTAGE_SEC = 7 * 24 * 60 * 60;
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
  processing_since: number | null;
  client_seen_at: number | null;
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
 *    Re-enqueue up to 3 times, then mark `failed` so the UI offers Regenerate. A re-drive that
 *    could not reach the queue is not counted, so a jobs outage never fails recordings by itself.
 */
export async function reconcileRecordings(env: PaperBindings): Promise<void> {
  if (!env.DB) return;
  const now = Math.floor(Date.now() / 1000);

  const staleUploads = await env.DB.prepare(
    `SELECT id, workspace_id, r2_prefix, uploaded_parts, expected_parts, started_at, ended_at, updated_at, stt_attempts, processing_since, client_seen_at
     FROM recordings WHERE status = 'uploading' AND updated_at < ?1
       AND ((client_seen_at IS NULL AND updated_at < ?3) OR client_seen_at < ?1)
     ORDER BY updated_at ASC LIMIT ?2`
  )
    .bind(now - STALE_LIVE_RECORDER_SEC, BATCH, now - STALE_UPLOADING_SEC)
    .all<Row>();
  for (const r of staleUploads.results ?? []) {
    // The last sign of the recorder: a part upload or, while paused, a heartbeat.
    const lastSeen = Math.max(r.updated_at, r.client_seen_at ?? 0);
    if (r.uploaded_parts < 1 || !r.r2_prefix) {
      // A part that arrives later (extension back online) revives it: see the part upload route.
      await env.DB.prepare(
        "UPDATE recordings SET status = 'failed', merge_error = ?1, ended_at = COALESCE(ended_at, ?4), updated_at = ?2, auto_finalized_at = ?2 WHERE id = ?3 AND status = 'uploading' AND uploaded_parts < 1"
      )
        .bind('No audio reached Paper before the recorder stopped.', now, r.id, lastSeen)
        .run();
      continue;
    }
    // `uploaded_parts = ?4`: a part that landed since the SELECT bumps it, and the row waits a tick.
    const claimed = await env.DB.prepare(
      "UPDATE recordings SET status = 'processing', expected_parts = ?1, ended_at = COALESCE(ended_at, ?5), updated_at = ?2, processing_since = ?2, stt_attempts = 0, merge_error = NULL, auto_finalized_at = ?2 WHERE id = ?3 AND status = 'uploading' AND uploaded_parts = ?4"
    )
      .bind(r.uploaded_parts, now, r.id, r.uploaded_parts, lastSeen)
      .run();
    if ((claimed.meta?.changes ?? 0) < 1) continue;
    const ok = await enqueueMerge(env, { ...r, ended_at: r.ended_at ?? lastSeen }, r.uploaded_parts, now);
    if (!ok) {
      await env.DB.prepare('UPDATE recordings SET merge_error = ?1 WHERE id = ?2')
        .bind(QUEUE_UNREACHABLE, r.id)
        .run();
    }
    console.warn('[reconcile] auto-finalized abandoned upload', r.id, 'parts', r.uploaded_parts, 'enqueued', ok);
  }

  // Stuck merges after 30 min; a finalize whose enqueue never reached jobs after a minute, so
  // transcription starts as soon as the jobs service is reachable again.
  const stuck = await env.DB.prepare(
    `SELECT id, workspace_id, r2_prefix, uploaded_parts, expected_parts, started_at, ended_at, updated_at, stt_attempts, processing_since, client_seen_at
     FROM recordings WHERE status = 'processing' AND (updated_at < ?1 OR (updated_at < ?3 AND merge_error = ?4))
     ORDER BY updated_at ASC LIMIT ?2`
  )
    .bind(now - STALE_PROCESSING_SEC, BATCH, now - QUEUE_RETRY_SEC, QUEUE_UNREACHABLE)
    .all<Row>();
  for (const r of stuck.results ?? []) {
    // `updated_at` (above) is the progress clock: live merges bump it, so they are left alone.
    // The 7-day give-up clock runs from when the row last entered `processing` (legacy rows:
    // capture time), so a Regenerate of an old meeting is not failed on its first stale check.
    const processingSince = r.processing_since ?? r.ended_at ?? r.started_at ?? r.updated_at;
    if (now - processingSince > MAX_QUEUE_OUTAGE_SEC) {
      await env.DB.prepare(
        "UPDATE recordings SET status = 'failed', merge_error = COALESCE(merge_error, ?1), updated_at = ?2 WHERE id = ?3 AND status = 'processing'"
      )
        .bind('Transcription could not be started for 7 days.', now, r.id)
        .run();
      console.warn('[reconcile] marked failed: never transcribed within 7 days', r.id);
      continue;
    }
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
      // The job never reached the queue: give the attempt back so an outage can't exhaust retries.
      await env.DB.prepare(
        'UPDATE recordings SET stt_attempts = MAX(0, stt_attempts - 1), merge_error = ?1 WHERE id = ?2'
      )
        .bind(QUEUE_UNREACHABLE, r.id)
        .run();
    } else {
      // Reached the queue: stop the one-minute retry; the 30-minute rule covers a lost job.
      await env.DB.prepare('UPDATE recordings SET merge_error = NULL WHERE id = ?1 AND merge_error = ?2')
        .bind(r.id, QUEUE_UNREACHABLE)
        .run();
    }
    console.warn('[reconcile] re-drove stuck STT', r.id, 'attempt', r.stt_attempts + 1, 'enqueued', ok);
  }
}
