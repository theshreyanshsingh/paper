import type { RecordingTranscriptionRequestedEvent } from '@paper/shared';
import { embedEventSchema } from '@paper/shared';
import type Redis from 'ioredis';
import { generateRecordingAiSummaryLlm } from '../lib/openrouter-recording-summary';
import { generateRecordingTitleLlm } from '../lib/openrouter-recording-title';
import { transcribeSource, type SttSegment } from './stt-provider';

const synthMeetingId = (recordingId: string) => `rec:${recordingId}`;

function formatMsClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

function segmentsToTranscriptMarkdown(segments: SttSegment[]): string {
  if (segments.length === 0) {
    return '';
  }
  return segments
    .map((s) => {
      const range = `${formatMsClock(s.startMs)} – ${formatMsClock(s.endMs)}`;
      const sp = s.speakerLabel?.trim() ? `\n*${s.speakerLabel.trim()}*` : '';
      return `**[${range}]**${sp}\n\n${s.text.trim()}`;
    })
    .join('\n\n---\n\n');
}

type CompleteSttPayload = {
  recordingId: string;
  at?: number;
  suggestedTitle?: string;
  transcriptMarkdown?: string;
  aiSummaryMarkdown?: string;
};

async function postCompleteStt(base: string, secret: string, payload: CompleteSttPayload): Promise<boolean> {
  const at = payload.at ?? Math.floor(Date.now() / 1000);
  const body: Record<string, unknown> = { recordingId: payload.recordingId, at };
  if (payload.suggestedTitle && payload.suggestedTitle.trim().length > 0) {
    body.suggestedTitle = payload.suggestedTitle.trim().slice(0, 512);
  }
  if (payload.transcriptMarkdown != null) {
    body.transcriptMarkdown = payload.transcriptMarkdown;
  }
  if (payload.aiSummaryMarkdown != null) {
    body.aiSummaryMarkdown = payload.aiSummaryMarkdown;
  }
  const status = await fetch(`${base}/v1/internal/recording/complete-stt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
    body: JSON.stringify(body),
  });
  if (!status.ok) {
    console.warn('[recording-stt] complete-stt failed', status.status, await status.text());
    return false;
  }
  return true;
}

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

  // eslint-disable-next-line no-console
  console.log('[recording-stt] start', ev.recordingId);

  const wallClockMs =
    ev.recordingWallClockSec != null && ev.recordingWallClockSec > 0
      ? Math.round(ev.recordingWallClockSec * 1000)
      : undefined;
  const segments = await transcribeSource({
    kind: 'recording',
    r2Prefix: ev.r2Prefix,
    ...(wallClockMs != null ? { wallClockMs } : {}),
    ...(ev.openRouterSttModel != null ? { openRouterSttModel: ev.openRouterSttModel } : {}),
  });
  if (segments.length === 0) {
    console.warn(
      '[recording-stt] no STT text (0 R2 parts, or empty model output). r2Prefix=%j — see [stt] lines above. completing recording anyway.',
      ev.r2Prefix
    );
  }

  const fullText = segments.map((s) => s.text).join(' ').trim();
  const transcriptMarkdown = segmentsToTranscriptMarkdown(segments);
  const [suggestedTitle, aiSummaryMarkdown] = await Promise.all([
    generateRecordingTitleLlm(fullText),
    generateRecordingAiSummaryLlm(
      fullText.length >= 100 ? fullText : transcriptMarkdown.replace(/\s+/g, ' ').trim()
    ),
  ]);

  for (const segment of segments) {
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
      await postCompleteStt(base, secret, { recordingId: ev.recordingId, suggestedTitle });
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
      await postCompleteStt(base, secret, { recordingId: ev.recordingId, suggestedTitle });
      return;
    }
    await ctx.redis.lpush('paper:queue:embedding', JSON.stringify(evp.data));
    console.log('[recording-stt] segment + embed queued', ev.recordingId, row.id);
  }

  const completeOk = await postCompleteStt(base, secret, {
    recordingId: ev.recordingId,
    suggestedTitle,
    transcriptMarkdown,
    ...(aiSummaryMarkdown != null && aiSummaryMarkdown.length > 0
      ? { aiSummaryMarkdown }
      : {}),
  });
  if (completeOk) {
    void fetch(`${base}/v1/internal/recording/ready-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
      body: JSON.stringify({ recordingId: ev.recordingId }),
    })
      .then((r) => (r.ok ? undefined : r.text().then((t) => console.warn('[recording-stt] ready-email failed', r.status, t.slice(0, 400)))))
      .catch((e) => console.warn('[recording-stt] ready-email request failed', e));
    void fetch(`${base}/v1/internal/recording/participant-notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
      body: JSON.stringify({ recordingId: ev.recordingId }),
    })
      .then((r) =>
        r.ok ? undefined : r.text().then((t) => console.warn('[recording-stt] participant-notify failed', r.status, t.slice(0, 400)))
      )
      .catch((e) => console.warn('[recording-stt] participant-notify request failed', e));
  }
}
