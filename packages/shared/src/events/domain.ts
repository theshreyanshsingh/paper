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
  /**
   * Merge generation that produced this segment (Redis `paper:merge:gen:<recordingId>`). Jobs drop
   * embed events from an older generation, so a re-merge can't be undone by stale queued events.
   */
  mergeGeneration: z.number().int().nonnegative().optional(),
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
  /**
   * User-requested regenerate: ignore cached per-part STT and transcribe every part again
   * (with `openRouterSttModel` when set). Automatic re-drives leave this unset and reuse the cache.
   */
  retranscribe: z.boolean().optional(),
});

/** Recording deleted: jobs remove its search vectors (Postgres `embed_chunks`, meeting `rec:<id>`). */
export const recordingEmbeddingsPurgeSchema = eventEnvelopeBaseSchema.extend({
  type: z.literal('recording.embeddings.purge'),
  recordingId: z.string().min(1),
  idempotencyKey: z.string().min(1),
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
  /** Queued by a Regenerate: transcribe again even when this part already has a transcript. */
  retranscribe: z.boolean().optional(),
});

/** Per-user events (no single workspace): the weekly digest spans every workspace the user records in. */
const userEventBaseSchema = eventEnvelopeBaseSchema.omit({ workspaceId: true });

export const weeklyDigestRecipientSchema = z.object({
  userId: z.string().min(1).max(128),
  /** Local date (YYYY-MM-DD) of the Saturday the digest is for; see `weeklyDigestWindow`. */
  weekKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/**
 * Worker cron → jobs: the recipients one tick claimed in D1 `weekly_digest_sends`. Jobs fans this out
 * into one `weekly.digest.requested` per user, so a tick costs the Worker a single enqueue call.
 */
export const weeklyDigestBatchSchema = userEventBaseSchema.extend({
  type: z.literal('weekly.digest.batch'),
  recipients: z.array(weeklyDigestRecipientSchema).min(1).max(500),
  idempotencyKey: z.string().min(1),
});

/** Build + send one user's weekly digest (LLM "week in review" + Resend) in jobs. */
export const weeklyDigestRequestedSchema = userEventBaseSchema.extend({
  type: z.literal('weekly.digest.requested'),
  ...weeklyDigestRecipientSchema.shape,
  idempotencyKey: z.string().min(1),
});

export const domainEventSchema = z.discriminatedUnion('type', [
  transcribeEventSchema,
  embedEventSchema,
  emailDeliveryEventSchema,
  agentUserMessageEventSchema,
  recordingTranscriptionRequestedSchema,
  recordingPartTranscriptionQueuedSchema,
  recordingEmbeddingsPurgeSchema,
  weeklyDigestBatchSchema,
  weeklyDigestRequestedSchema,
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
export type RecordingEmbeddingsPurgeEvent = z.infer<typeof recordingEmbeddingsPurgeSchema>;
export type WeeklyDigestRecipient = z.infer<typeof weeklyDigestRecipientSchema>;
export type WeeklyDigestBatchEvent = z.infer<typeof weeklyDigestBatchSchema>;
export type WeeklyDigestRequestedEvent = z.infer<typeof weeklyDigestRequestedSchema>;
export type DomainEvent = z.infer<typeof domainEventSchema>;
export type ChatRequestBody = z.infer<typeof chatRequestBodySchema>;
