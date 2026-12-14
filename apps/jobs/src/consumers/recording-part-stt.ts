import type { RecordingPartTranscriptionQueuedEvent } from '@paper/shared';
import { getObjectBytes } from '../lib/r2-s3-read';
import { transcribeWebmWithOpenRouterTimedSegments } from '../lib/openrouter-stt';
import { internalApiConfig, internalFetchOk, permanentError, retryableError } from '../lib/http';
import { resolveOpenRouterCredential, type OpenRouterCredential } from '../lib/openrouter-key';

export function hasWebmHeader(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
}

/** Serialized form stored in `recording_part_stt.text` (parsed by the merge consumer). */
export function serializeTimedPartStt(segments: Array<{ startSec: number; endSec: number; text: string }>): string {
  return JSON.stringify({ kind: 'timed_segments_v1', segments });
}

/**
 * Transcribe one stored part and return the serialized row text.
 * Throws `RetryableError` for transient failures (R2 / OpenRouter), `PermanentError` when the part
 * cannot be transcribed no matter how often we retry (including a refused workspace OpenRouter key).
 */
export async function transcribePartObject(
  r2ObjectKey: string,
  credential: OpenRouterCredential,
  model?: string
): Promise<string> {
  const buf = await getObjectBytes(r2ObjectKey);
  if ('error' in buf) {
    if (buf.status === 404 || /^Set R2_/.test(buf.error)) {
      throw permanentError(`R2 object missing: ${r2ObjectKey}`);
    }
    throw retryableError(`R2 get failed: ${buf.error}`);
  }
  if (!hasWebmHeader(buf)) {
    // Legacy MediaRecorder continuation fragments: not decodable on their own. Record an empty
    // row so the merge step does not wait for it.
    console.warn('[recording-part-stt] non-standalone WebM fragment; storing empty row', r2ObjectKey);
    return serializeTimedPartStt([]);
  }
  const segments = await transcribeWebmWithOpenRouterTimedSegments(buf, credential, { model });
  return serializeTimedPartStt(segments);
}

export async function upsertPartStt(recordingId: string, partIndex: number, text: string): Promise<void> {
  await internalFetchOk(`/v1/internal/recording/${encodeURIComponent(recordingId)}/part-stt`, {
    method: 'POST',
    body: { partIndex, text },
  });
}

/**
 * Part jobs queued by a Regenerate merge (`enqueuePartJobs` in `recording-stt.ts`) carry
 * `retranscribe: true`. Events queued before that flag existed are recognized by their idempotency
 * key ending in `-re-<runId>` (upload-time jobs use `rec-<id>-part-<n>`).
 */
export function isRetranscribePartEvent(
  ev: Pick<RecordingPartTranscriptionQueuedEvent, 'idempotencyKey' | 'retranscribe'>
): boolean {
  return ev.retranscribe === true || /-re-\d+$/.test(ev.idempotencyKey);
}

async function partSttRowExists(recordingId: string, partIndex: number): Promise<boolean> {
  const r = await internalFetchOk(
    `/v1/internal/recording/${encodeURIComponent(recordingId)}/part-stt?partIndex=${partIndex}`
  );
  const j = (await r.json()) as { parts?: Array<{ partIndex: number }> };
  return (j.parts ?? []).some((p) => p.partIndex === partIndex);
}

/**
 * One standalone WebM segment: download single object from R2, STT, persist row for finalize merge.
 * Any failure throws so the queue registry retries with backoff (and the merge step transcribes
 * the part inline if it is still missing).
 *
 * Skipped when the part already has a row (the merge transcribed it inline, or an upload retry
 * queued it twice), except in a Regenerate run, which transcribes every part again.
 */
export async function processRecordingPartTranscription(ev: RecordingPartTranscriptionQueuedEvent): Promise<void> {
  internalApiConfig();
  if (!isRetranscribePartEvent(ev) && (await partSttRowExists(ev.recordingId, ev.partIndex))) {
    console.log('[recording-part-stt] skip: part already transcribed', ev.recordingId, ev.partIndex);
    return;
  }
  // The recording's workspace pays: its own OpenRouter key when it has one.
  const credential = await resolveOpenRouterCredential(ev.workspaceId);
  if (!credential) {
    throw permanentError('OPENROUTER_API_KEY is not set');
  }
  const text = await transcribePartObject(ev.r2ObjectKey, credential, ev.openRouterSttModel);
  await upsertPartStt(ev.recordingId, ev.partIndex, text);
  console.log('[recording-part-stt] ok', ev.recordingId, ev.partIndex);
}
