import type { TranscribeEvent } from '@paper/shared';
import type Redis from 'ioredis';
import { transcribeSource } from './stt-provider';
import { resolveOpenRouterCredential } from '../lib/openrouter-key';

export async function processSttMessage(ev: TranscribeEvent, ctx: { redis: Redis }): Promise<void> {
  const base = process.env.PAPER_API_BASE?.replace(/\/$/, '');
  const secret = process.env.PAPER_INTERNAL_SECRET;
  if (!base || !secret) {
    console.log('[stt] skip (set PAPER_API_BASE + PAPER_INTERNAL_SECRET to append D1 + queue embed)', ev.meetingId);
    return;
  }

  const segments = await transcribeSource(
    { kind: 'object', r2ObjectKey: ev.r2ObjectKey },
    await resolveOpenRouterCredential(ev.workspaceId)
  );
  if (segments.length === 0) {
    console.log('[stt] no transcript segments emitted', ev.meetingId);
    return;
  }
  for (const segment of segments) {
    const r = await fetch(
      `${base}/v1/workspaces/${encodeURIComponent(ev.workspaceId)}/meetings/${encodeURIComponent(
        ev.meetingId
      )}/segments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
        body: JSON.stringify(segment),
      }
    );
    if (!r.ok) {
      console.error('[stt] Worker segment append failed', r.status, await r.text());
      return;
    }
    const row = (await r.json()) as { id: string; sequence: number; text: string; startMs?: number; endMs?: number };
    const embedPayload = {
      type: 'embedding.queued' as const,
      workspaceId: ev.workspaceId,
      meetingId: ev.meetingId,
      segmentId: row.id,
      idempotencyKey: `embed-${row.id}`,
      segmentText: row.text,
      startMs: row.startMs ?? 0,
      endMs: row.endMs ?? 1500,
      occurredAt: new Date().toISOString(),
    };
    await ctx.redis.lpush('paper:queue:embedding', JSON.stringify(embedPayload));
    console.log('[stt] segment written + embed queued', ev.meetingId, row.id);
  }
}
