import { z } from 'zod';
import { workspaceContextSchema } from '../workspace/context';

export const eventEnvelopeBaseSchema = z.object({
  workspaceId: z.string().min(1),
  type: z.string().min(1),
  idempotencyKey: z.string().min(1).optional(),
  occurredAt: z.string().datetime().optional(),
});

export const transcribeEventSchema = eventEnvelopeBaseSchema.extend({
  type: z.literal('transcription.queued'),
  meetingId: z.string().min(1),
  r2ObjectKey: z.string().min(1),
});

export const embedEventSchema = eventEnvelopeBaseSchema.extend({
  type: z.literal('embedding.queued'),
  meetingId: z.string().min(1),
  segmentId: z.string().min(1),
  /** Segment body for embedding (avoids D1 reads from the jobs process). */
  segmentText: z.string().min(1).optional(),
  startMs: z.number().int().optional(),
  endMs: z.number().int().optional(),
});

export const emailDeliveryEventSchema = eventEnvelopeBaseSchema.extend({
  type: z.literal('email.delivery.requested'),
  meetingId: z.string().min(1),
  userId: z.string().min(1),
  kind: z.enum(['transcript_ready']),
  idempotencyKey: z.string().min(1),
});

export const agentUserMessageEventSchema = eventEnvelopeBaseSchema.extend({
  type: z.literal('agent.user.message'),
  meetingId: z.string().min(1),
  userId: z.string().min(1),
  text: z.string().min(1),
});

export const recordingTranscriptionRequestedSchema = eventEnvelopeBaseSchema.extend({
  type: z.literal('recording.transcription.requested'),
  recordingId: z.string().min(1),
  r2Prefix: z.string().min(1),
  idempotencyKey: z.string().min(1),
  occurredAt: z.string().datetime().optional(),
  /** Wall-clock capture length (seconds); caps STT segment endMs when part time-slices overestimate. */
  recordingWallClockSec: z.number().nonnegative().optional(),
  /** Number of uploaded MediaRecorder parts expected before final transcript merge. */
  expectedParts: z.number().int().min(0).max(100_000).optional(),
  /** Per-run OpenRouter model id (e.g. google/gemini-3.1-flash-lite). */
  openRouterSttModel: z.string().min(1).max(160).optional(),
});

/** After each extension WebM part upload; jobs STT this object only (incremental pipeline). */
export const recordingPartTranscriptionQueuedSchema = eventEnvelopeBaseSchema.extend({
  type: z.literal('recording.part.transcription.queued'),
  recordingId: z.string().min(1),
  partIndex: z.number().int().min(0),
  r2ObjectKey: z.string().min(1),
  idempotencyKey: z.string().min(1),
  occurredAt: z.string().datetime().optional(),
  openRouterSttModel: z.string().min(1).max(160).optional(),
});

export const domainEventSchema = z.discriminatedUnion('type', [
  transcribeEventSchema,
  embedEventSchema,
  emailDeliveryEventSchema,
  agentUserMessageEventSchema,
  recordingTranscriptionRequestedSchema,
  recordingPartTranscriptionQueuedSchema,
]);

export const parseDomainEvent = (value: unknown) => {
  return domainEventSchema.safeParse(value);
};

export const chatRequestBodySchema = z.object({
  text: z.string().min(1).max(16000),
  context: workspaceContextSchema,
  meetingId: z.string().min(1),
});

export type TranscribeEvent = z.infer<typeof transcribeEventSchema>;
export type EmbedEvent = z.infer<typeof embedEventSchema>;
export type EmailDeliveryEvent = z.infer<typeof emailDeliveryEventSchema>;
export type AgentUserMessageEvent = z.infer<typeof agentUserMessageEventSchema>;
export type RecordingTranscriptionRequestedEvent = z.infer<typeof recordingTranscriptionRequestedSchema>;
export type RecordingPartTranscriptionQueuedEvent = z.infer<typeof recordingPartTranscriptionQueuedSchema>;
export type DomainEvent = z.infer<typeof domainEventSchema>;
export type ChatRequestBody = z.infer<typeof chatRequestBodySchema>;
