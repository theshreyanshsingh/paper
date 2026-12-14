import type { EmbedEvent } from '@paper/shared';
import type Redis from 'ioredis';
import { embedTextOpenRouter } from '../lib/openrouter-embed';
import { resolveOpenRouterCredential } from '../lib/openrouter-key';
import { chunkTextForEmbedding } from '../lib/chunk-text';
import { currentMergeGeneration, recordingIdFromVectorMeetingId } from '../lib/merge-generation';
import { deleteEmbeddingsForSegment, insertEmbeddingChunk } from '../repositories/vectors';

/**
 * Generation of the recording this event belongs to, when the event carries one (recording merges
 * do; Worker re-embeds of meeting segments don't). `null` = no generation check.
 */
function generationOf(ev: EmbedEvent): { recordingId: string; gen: number } | null {
  const recordingId = recordingIdFromVectorMeetingId(ev.meetingId);
  if (ev.mergeGeneration == null || !recordingId) return null;
  return { recordingId, gen: ev.mergeGeneration };
}

export async function processEmbedMessage(ev: EmbedEvent, ctx: { redis: Redis }): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log('[embed] skip (no DATABASE_URL for pgvector)', ev.meetingId, ev.segmentId);
    return;
  }

  const rawText = ev.segmentText?.trim() ?? '';
  if (!rawText) {
    console.log('[embed] skip (no segmentText)', ev.meetingId, ev.segmentId);
    return;
  }
  /** A newer merge (or a delete) replaced this recording's segments: this event is stale. */
  const genCheck = generationOf(ev);
  if (genCheck && genCheck.gen < (await currentMergeGeneration(ctx.redis, genCheck.recordingId))) {
    console.log('[embed] skip (superseded merge generation)', ev.meetingId, ev.segmentId, genCheck.gen);
    return;
  }
  /** The workspace pays: its own OpenRouter key when it has one (never the platform key instead). */
  const credential = await resolveOpenRouterCredential(ev.workspaceId);
  if (!credential) {
    console.log('[embed] skip (no OPENROUTER_API_KEY)', ev.meetingId, ev.segmentId);
    return;
  }
  /** Re-embed: drop old vector rows for this segment so chunk_index set can change. */
  await deleteEmbeddingsForSegment({
    databaseUrl: url,
    meetingId: ev.meetingId,
    segmentId: ev.segmentId,
  });
  const chunks = chunkTextForEmbedding(rawText);
  const startMs = ev.startMs ?? 0;
  const endMs = ev.endMs ?? 0;

  for (let i = 0; i < chunks.length; i++) {
    const text = chunks[i]!;
    const embedding = await embedTextOpenRouter(text, credential);
    await insertEmbeddingChunk({
      databaseUrl: url,
      row: {
        workspaceId: ev.workspaceId,
        meetingId: ev.meetingId,
        segmentId: ev.segmentId,
        chunkIndex: i,
        content: text,
        startMs,
        endMs,
        embedding,
      },
    });
  }
  /**
   * A merge/purge bumps the generation *before* clearing the recording's vectors. If it happened
   * while we were embedding, our rows may have landed after that clear: remove them ourselves.
   */
  if (genCheck && genCheck.gen < (await currentMergeGeneration(ctx.redis, genCheck.recordingId))) {
    await deleteEmbeddingsForSegment({ databaseUrl: url, meetingId: ev.meetingId, segmentId: ev.segmentId });
    console.log('[embed] superseded while embedding; removed rows', ev.meetingId, ev.segmentId, genCheck.gen);
    return;
  }
  console.log('[embed] stored vector row(s)', ev.meetingId, ev.segmentId, 'chunks', chunks.length);
}
