import { z } from 'zod';

export {
  type ChatRequestBody,
  type DomainEvent,
  type AgentUserMessageEvent,
  type EmailDeliveryEvent,
  type EmbedEvent,
  type TranscribeEvent,
  eventEnvelopeBaseSchema,
  transcribeEventSchema,
  embedEventSchema,
  emailDeliveryEventSchema,
  agentUserMessageEventSchema,
  domainEventSchema,
  parseDomainEvent,
  chatRequestBodySchema,
} from '../events/domain';

export { workspaceContextSchema, type WorkspaceContext } from '../workspace/context';

export const postMeetingRequestSchema = z.object({
  title: z.string().optional(),
  sourceApp: z.enum(['google_meet', 'teams', 'zoom']),
});

export const transcriptCursorSchema = z.object({
  afterSequence: z.number().int().min(0).optional(),
  afterId: z.string().optional(),
});

export const createMeetingPathSchema = z.object({
  workspaceId: z.string().min(1),
});

export const meetingPathSchema = z.object({
  workspaceId: z.string().min(1),
  meetingId: z.string().min(1),
});
