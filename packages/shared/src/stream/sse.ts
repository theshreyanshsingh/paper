import { z } from 'zod';

export const transcriptSseDataSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('segment'),
    meetingId: z.string().min(1),
    segmentId: z.string().min(1),
    sequence: z.number().int().min(0),
    text: z.string(),
    startMs: z.number().int(),
    endMs: z.number().int(),
  }),
  z.object({
    type: z.literal('heartbeat'),
    t: z.number().int(),
  }),
]);

export type TranscriptSseData = z.infer<typeof transcriptSseDataSchema>;
