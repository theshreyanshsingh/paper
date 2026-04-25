import { z } from 'zod';

export const vectorChunkInputSchema = z.object({
  workspaceId: z.string().min(1),
  meetingId: z.string().min(1),
  segmentId: z.string().min(1),
  chunkIndex: z.number().int().min(0),
  content: z.string().min(1),
  startMs: z.number().int(),
  endMs: z.number().int(),
});

export type VectorChunkInput = z.infer<typeof vectorChunkInputSchema>;

export const defaultEmbeddingModelDimension = 1536;
