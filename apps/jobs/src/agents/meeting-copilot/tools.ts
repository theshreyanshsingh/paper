import { z } from 'zod';
import { embedTextOpenRouter } from '../../lib/openrouter-embed';
import { resolveOpenRouterCredential } from '../../lib/openrouter-key';
import { searchSimilarChunks } from '../../repositories/vectors';

const searchTranscriptInput = z.object({
  query: z.string(),
  topK: z.number().int().min(1).max(20).default(6),
  meetingId: z.string().min(1),
  workspaceId: z.string().min(1),
  timeStartMs: z.number().int().optional(),
  timeEndMs: z.number().int().optional(),
});

export type SearchTranscriptInput = z.infer<typeof searchTranscriptInput>;

export async function searchTranscriptSemantic(i: SearchTranscriptInput): Promise<string> {
  const p = searchTranscriptInput.parse(i);
  const url = process.env.DATABASE_URL;
  // Query embeddings are billed to the meeting's workspace (its own OpenRouter key when it has one).
  const credential = url ? await resolveOpenRouterCredential(p.workspaceId) : null;
  if (!url || !credential) {
    return JSON.stringify({
      ok: true,
      meetingId: p.meetingId,
      workspaceId: p.workspaceId,
      hits: [] as { content: string; segmentId: string; chunkIndex: number }[],
      note: 'DATABASE_URL and OPENROUTER_API_KEY not set; no vector search',
    });
  }
  const qe = await embedTextOpenRouter(p.query, credential);
  const hits = await searchSimilarChunks({
    databaseUrl: url,
    workspaceId: p.workspaceId,
    meetingId: p.meetingId,
    queryEmbedding: qe,
    k: p.topK,
  });
  return JSON.stringify({ ok: true, meetingId: p.meetingId, workspaceId: p.workspaceId, hits });
}

const windowInput = z.object({
  startMs: z.number().int(),
  endMs: z.number().int(),
  meetingId: z.string().min(1),
  workspaceId: z.string().min(1),
});

export type TranscriptWindowInput = z.infer<typeof windowInput>;

export async function getTranscriptWindow(i: TranscriptWindowInput): Promise<string> {
  const p = windowInput.parse(i);
  return JSON.stringify({
    ok: true,
    text: `window ${p.startMs}-${p.endMs} for ${p.meetingId} (workspace ${p.workspaceId})`,
  });
}
