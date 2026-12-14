import { z } from 'zod';
import { agentAttachmentRefSchema } from './attachments';

/** Stored on `agent_threads.status` in D1 */
export const agentThreadStatusSchema = z.enum(['idle', 'running', 'interrupted', 'error', 'completed']);
export type AgentThreadStatus = z.infer<typeof agentThreadStatusSchema>;

/**
 * Streamed to clients (SSE) after persisting each row in `agent_stream_events`.
 * Extend with new variants as features grow; keep backwards-compatible `kind` literals.
 */
export const agentWirePayloadSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('assistant_delta'),
    /** Incremental assistant text (model output) */
    text: z.string(),
  }),
  z.object({
    kind: z.literal('assistant_message'),
    /** Full assistant reply for the current model turn (optional; when not streaming token-by-token UX) */
    text: z.string(),
  }),
  z.object({
    kind: z.literal('thread_title'),
    /** Persisted chat title after first user message (streamed so UI updates immediately). */
    title: z.string().min(1).max(256),
  }),
  z.object({
    kind: z.literal('tool_start'),
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
    /** UI-safe hint (e.g. web search query). Optional for older streams. */
    detail: z.string().max(280).optional(),
    /** Deep research: exact Tavily query strings for rotating status UI (batch or single `query`). */
    researchQueries: z.array(z.string().max(520)).max(36).optional(),
  }),
  z.object({
    kind: z.literal('tool_end'),
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
  }),
  z.object({
    kind: z.literal('tool_result'),
    toolCallId: z.string().min(1),
    /** Tool id for dashboards (optional on older streams). */
    toolName: z.string().min(1).max(96).optional(),
    /** Truncated for wire if huge */
    resultPreview: z.string(),
    isError: z.boolean(),
  }),
  z.object({
    kind: z.literal('error'),
    code: z.string(),
    message: z.string(),
  }),
  z.object({
    kind: z.literal('done'),
    completed: z.boolean(),
  }),
  z.object({
    kind: z.literal('interrupted'),
    recoverable: z.boolean(),
    reason: z.string().optional(),
    lastSeq: z.number().int().optional(),
  }),
]);

export type AgentWirePayload = z.infer<typeof agentWirePayloadSchema>;

/** One SSE line envelope: persist `seq` + `event` to D1 before enqueue. */
export const agentWireEventEnvelopeSchema = z.object({
  seq: z.number().int().min(1),
  threadId: z.string().min(1),
  event: agentWirePayloadSchema,
});

export type AgentWireEventEnvelope = z.infer<typeof agentWireEventEnvelopeSchema>;

export const agentReplayCursorSchema = z.object({
  /** Resume stream replay after this seq (exclusive) */
  afterSeq: z.number().int().min(0).optional(),
});

export type AgentReplayCursor = z.infer<typeof agentReplayCursorSchema>;

export const agentCreateThreadBodySchema = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  title: z.string().max(256).optional(),
});

/** Dashboard branch: hydrate inherited transcript before first send (no agent run). */
export const agentSeedBranchTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().max(96_000),
  /** Dashboard sends JS epoch ms when present; Worker stores unix seconds in D1. */
  createdAt: z.number().int().optional(),
  recordings: z
    .array(z.object({ id: z.string().min(1).max(128), title: z.string().max(512) }))
    .max(8)
    .optional(),
});

export const agentSeedBranchBodySchema = z
  .object({
    webUserId: z.string().min(1),
    workspaceId: z.string().min(1),
    turns: z.array(agentSeedBranchTurnSchema).min(1).max(160),
    /** When branching from an existing thread: persisted parent thread id. */
    parentThreadId: z.string().uuid().optional(),
    /** Assistant `agent_messages.id` on the parent thread (branch cut point). */
    branchAnchorMessageId: z.string().uuid().optional(),
  })
  .superRefine((v, ctx) => {
    const hasParent = Boolean(v.parentThreadId?.trim());
    const hasAnchor = Boolean(v.branchAnchorMessageId?.trim());
    if (hasParent !== hasAnchor) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'parentThreadId and branchAnchorMessageId must both be provided or both omitted',
        path: ['parentThreadId'],
      });
    }
  });

export type AgentSeedBranchTurn = z.infer<typeof agentSeedBranchTurnSchema>;

export const agentListThreadsQuerySchema = z.object({
  webUserId: z.string().min(1),
  /** Only this workspace's threads; omit to list across every workspace the user is a member of. */
  workspaceId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Optional client clock / zone for assistant system prompt (trusted for display only). */
export const agentClientContextSchema = z.object({
  /** `Intl.DateTimeFormat().resolvedOptions().timeZone` e.g. America/New_York */
  timeZone: z.string().max(128).optional(),
  /** Minutes east of UTC (JS `Date.getTimezoneOffset()` is negated in wire for clarity elsewhere). Prefer sending `utcIso` instead. */
  utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
  /** Browser `new Date().toISOString()` at send time */
  utcIso: z.string().max(64).optional(),
  /** Dashboard “Deep research” — phased multi-query web lookups (plan → search → summarize). */
  deepResearch: z.boolean().optional(),
});

export type AgentClientContext = z.infer<typeof agentClientContextSchema>;

export const agentAppendMessageBodySchema = z
  .object({
    webUserId: z.string().min(1),
    workspaceId: z.string().min(1),
    /** Non-empty preferred; empty allowed when attachments are provided (validated below). */
    text: z.string().max(16_000),
    /** R2-backed refs from `/v1/internal/agent/attachments` (max 5) */
    attachments: z.array(agentAttachmentRefSchema).max(5).optional(),
    /** Paper recordings the user attached from the dashboard (max 3); transcript is hydrated server-side. */
    recordingIds: z.array(z.string().min(1).max(128)).max(3).optional(),
    /** Client idempotency for user message inserts */
    clientMessageId: z.string().max(128).optional(),
    /** Wall clock/time zone hints for grounding “today”, etc. */
    clientContext: agentClientContextSchema.optional(),
  })
  .superRefine((v, ctx) => {
    const hasText = v.text.trim().length > 0;
    const hasAtt = (v.attachments?.length ?? 0) > 0;
    const hasRec = (v.recordingIds?.length ?? 0) > 0;
    if (!hasText && !hasAtt && !hasRec) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide message text, at least one attachment, or a recording',
        path: ['text'],
      });
    }
  });

export const agentContinueBodySchema = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  /** Bump from last response for idempotent continue */
  continuationRevision: z.number().int().min(0).optional(),
});

export const agentPatchThreadBodySchema = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  title: z.string().min(1).max(256),
});

export const agentThreadIdQuerySchema = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
});

/** Worker: suggest Ask Paper follow-ups from the last exchange (OpenRouter JSON). */
export const agentFollowUpSuggestionsBodySchema = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  lastUserMessage: z.string().max(8_000),
  lastAssistantMessage: z.string().max(24_000),
});
