import type { RecordingPartTranscriptionQueuedEvent } from '@paper/shared';
import { getObjectBytes } from '../lib/r2-s3-read';
import { transcribeWebmWithOpenRouter } from '../lib/openrouter-stt';

/**
 * One uploaded WebM part: download single object from R2, STT, persist row for finalize merge.
 */
export async function processRecordingPartTranscription(ev: RecordingPartTranscriptionQueuedEvent): Promise<void> {
  if (process.env.PAPER_ENABLE_FRAGMENT_STT !== '1') {
    console.log('[recording-part-stt] skip fragment STT (full-recording STT owns final transcript)', ev.recordingId, ev.partIndex);
    return;
  }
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
  let text = '';
  try {
    text = (await transcribeWebmWithOpenRouter(buf, { model: ev.openRouterSttModel })).trim();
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
