import { z } from 'zod';

export const workspaceContextSchema = z.object({
  userId: z.string().min(1),
  workspaceId: z.string().min(1),
  organizationId: z.string().min(1).optional(),
});

export type WorkspaceContext = z.infer<typeof workspaceContextSchema>;
