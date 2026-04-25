import { z } from 'zod';

export const agentClientMessageSchema = z.object({
  kind: z.literal('user'),
  id: z.string().min(1),
  text: z.string().min(1).max(16000),
  meetingId: z.string().min(1),
  workspaceId: z.string().min(1),
});

export const agentServerMessageSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('token'), value: z.string() }),
  z.object({ kind: z.literal('tool_start'), name: z.string(), id: z.string() }),
  z.object({ kind: z.literal('tool_end'), name: z.string(), id: z.string() }),
  z.object({ kind: z.literal('error'), code: z.string(), message: z.string() }),
  z.object({ kind: z.literal('done'), id: z.string() }),
  z.object({ kind: z.literal('ping') }),
]);

export type AgentClientMessage = z.infer<typeof agentClientMessageSchema>;
export type AgentServerMessage = z.infer<typeof agentServerMessageSchema>;
