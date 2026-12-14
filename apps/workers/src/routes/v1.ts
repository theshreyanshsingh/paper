import { Hono } from 'hono';
import { chatRequestBodySchema } from '@paper/shared';
import { segmentsRoutes } from './segments';
import { transcriptSseRoutes } from './transcript-sse';
import { agentWsRoutes } from './agent-ws';
import { internalRoutes } from './internal';
import { recordingsRoutes } from './recordings';
import { withWorkspace } from '../middleware/workspace';
import { requireExtensionAuth, type ExtAuthVariables } from '../middleware/extension-auth';
import type { PaperBindings } from '../types';

export function createV1() {
  const v1 = new Hono<{ Bindings: PaperBindings; Variables: ExtAuthVariables }>();

  v1.use('/workspaces/:ws/*', withWorkspace);

  /** Echo stub (unused by web/extension) — still require extension auth so it isn't an open endpoint. */
  v1.post('/workspaces/:ws/chat', requireExtensionAuth, async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }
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
