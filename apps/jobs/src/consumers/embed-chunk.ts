import type { EmbedEvent } from '@paper/shared';
import { embedTextOpenRouter } from '../lib/openrouter-embed';
import { chunkTextForEmbedding } from '../lib/chunk-text';
import { deleteEmbeddingsForSegment, insertEmbeddingChunk } from '../repositories/vectors';

export async function processEmbedMessage(ev: EmbedEvent): Promise<void> {
  if (!process.env.OPENROUTER_API_KEY) {
    // eslint-disable-next-line no-console
    console.log('[embed] skip (no OPENROUTER_API_KEY)', ev.meetingId, ev.segmentId);
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    // eslint-disable-next-line no-console
    console.log('[embed] skip (no DATABASE_URL for pgvector)', ev.meetingId, ev.segmentId);
    return;
  }

  const rawText = ev.segmentText?.trim() ?? '';
  if (!rawText) {
    // eslint-disable-next-line no-console
    console.log('[embed] skip (no segmentText)', ev.meetingId, ev.segmentId);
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
    const embedding = await embedTextOpenRouter(text);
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
  // eslint-disable-next-line no-console
  console.log('[embed] stored vector row(s)', ev.meetingId, ev.segmentId, 'chunks', chunks.length);
}
