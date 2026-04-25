import { Hono } from 'hono';
import { chatRequestBodySchema } from '@paper/shared';
import { segmentsRoutes } from './segments';
import { transcriptSseRoutes } from './transcript-sse';
import { agentWsRoutes } from './agent-ws';
import { internalRoutes } from './internal';
import { recordingsRoutes } from './recordings';
import { withWorkspace } from '../middleware/workspace';
import type { PaperBindings } from '../types';

export function createV1() {
  const v1 = new Hono<{ Bindings: PaperBindings }>();

  v1.use('/workspaces/:ws/*', withWorkspace);

  v1.post('/workspaces/:ws/chat', async (c) => {
    const raw: unknown = await c.req.json();
    const parsed = chatRequestBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400);
    }
    const body = parsed.data;
    return c.json({
      ok: true,
      echo: body.text,
      meetingId: body.meetingId,
      workspace: body.context.workspaceId,
    });
  });

  v1.route('/', segmentsRoutes);
  v1.route('/', transcriptSseRoutes);
  v1.route('/', agentWsRoutes);
  v1.route('/', recordingsRoutes);
  v1.route('/internal', internalRoutes);
  return v1;
}
