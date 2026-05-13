import type { RecordingPartTranscriptionQueuedEvent } from '@paper/shared';
import { getObjectBytes } from '../lib/r2-s3-read';
import { transcribeWebmWithOpenRouterTimedSegments } from '../lib/openrouter-stt';

function hasWebmHeader(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
}

/**
 * One standalone WebM segment: download single object from R2, STT, persist row for finalize merge.
 * Older MediaRecorder time-slice continuation fragments do not start with EBML and are skipped;
 * those fragments caused 200 OK hallucinated transcripts from multimodal STT.
 */
export async function processRecordingPartTranscription(ev: RecordingPartTranscriptionQueuedEvent): Promise<void> {
  const base = process.env.PAPER_API_BASE?.replace(/\/$/, '');
  const secret = process.env.PAPER_INTERNAL_SECRET;
  if (!base || !secret) {
    console.log(
      '[recording-part-stt] skip (set PAPER_API_BASE + PAPER_INTERNAL_SECRET)',
      ev.recordingId,
      ev.partIndex
    );
    return;
  }
  const buf = await getObjectBytes(ev.r2ObjectKey);
  if ('error' in buf) {
    console.warn('[recording-part-stt] R2 get failed', ev.r2ObjectKey, buf.error);
    return;
  }
  if (!hasWebmHeader(buf)) {
    console.warn('[recording-part-stt] skip non-standalone WebM fragment', ev.recordingId, ev.partIndex, ev.r2ObjectKey);
    return;
  }
  let text = '';
  try {
    const segments = await transcribeWebmWithOpenRouterTimedSegments(buf, { model: ev.openRouterSttModel });
    text = JSON.stringify({ kind: 'timed_segments_v1', segments });
  } catch (e) {
    console.warn('[recording-part-stt] STT failed', ev.recordingId, ev.partIndex, e);
    return;
  }
  if (/^\(no speech detected\)$/i.test(text)) {
    text = '';
  }
  const r = await fetch(`${base}/v1/internal/recording/${encodeURIComponent(ev.recordingId)}/part-stt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
    body: JSON.stringify({ partIndex: ev.partIndex, text }),
  });
  if (!r.ok) {
    console.warn('[recording-part-stt] upsert failed', ev.recordingId, ev.partIndex, r.status, await r.text());
    return;
  }
  console.log('[recording-part-stt] ok', ev.recordingId, ev.partIndex);
}
