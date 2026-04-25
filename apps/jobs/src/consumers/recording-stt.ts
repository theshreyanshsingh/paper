import type { RecordingTranscriptionRequestedEvent } from '@paper/shared';
import { embedEventSchema } from '@paper/shared';
import type Redis from 'ioredis';
import { transcribeSource } from './stt-provider';

const synthMeetingId = (recordingId: string) => `rec:${recordingId}`;

/** Writes recording transcript rows in D1 and queues embedding chunks. */
export async function processRecordingTranscription(
  ev: RecordingTranscriptionRequestedEvent,
  ctx: { redis: Redis }
): Promise<void> {
  const base = process.env.PAPER_API_BASE?.replace(/\/$/, '');
  const secret = process.env.PAPER_INTERNAL_SECRET;
  if (!base || !secret) {
    console.log(
      '[recording-stt] skip (set PAPER_API_BASE + PAPER_INTERNAL_SECRET)',
      ev.recordingId
    );
    return;
  }

  const [segment] = await transcribeSource({ kind: 'recording', r2Prefix: ev.r2Prefix, recordingId: ev.recordingId });
  if (!segment) {
    console.log('[recording-stt] no transcript segments emitted', ev.recordingId);
    return;
  }
  const r = await fetch(
    `${base}/v1/workspaces/${encodeURIComponent(ev.workspaceId)}/recordings/${encodeURIComponent(
      ev.recordingId
    )}/segments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
      body: JSON.stringify(segment),
    }
  );
  if (!r.ok) {
    console.error('[recording-stt] segment append failed', r.status, await r.text());
    return;
  }
  const row = (await r.json()) as { id: string; sequence: number; text: string; startMs?: number; endMs?: number };
  const meetingId = synthMeetingId(ev.recordingId);
  const embedPayload = {
    type: 'embedding.queued' as const,
    workspaceId: ev.workspaceId,
    meetingId,
    segmentId: row.id,
    idempotencyKey: `embed-rec-${row.id}`,
    segmentText: row.text,
    startMs: row.startMs ?? 0,
    endMs: row.endMs ?? 1500,
    occurredAt: new Date().toISOString(),
  };
  const evp = embedEventSchema.safeParse(embedPayload);
  if (!evp.success) {
    console.error('[recording-stt] invalid embed event', evp.error);
    return;
  }
  await ctx.redis.lpush('paper:queue:embedding', JSON.stringify(evp.data));
  const now = Math.floor(Date.now() / 1000);
  const status = await fetch(`${base}/v1/internal/recording/complete-stt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
    body: JSON.stringify({ recordingId: ev.recordingId, at: now }),
  });
  if (!status.ok) {
    console.warn('[recording-stt] complete-stt failed', status.status, await status.text());
  }
  console.log('[recording-stt] segment + embed queued', ev.recordingId, row.id);
}
