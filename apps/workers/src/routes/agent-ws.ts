import { Hono } from 'hono';
import { upgradeWebSocket } from 'hono/cloudflare-workers';
import { agentClientMessageSchema, agentServerMessageSchema } from '@paper/shared';
import { requireExtensionAuth, type ExtAuthVariables } from '../middleware/extension-auth';
import type { PaperBindings } from '../types';

const app = new Hono<{ Bindings: PaperBindings; Variables: ExtAuthVariables }>();

/** `GET` upgrades to WebSocket: bidirectional agent chat (JSON frames per `packages/shared` WS types). */
app.get(
  '/workspaces/:ws/meetings/:m/agent/ws',
  requireExtensionAuth,
  async (c, next) => {
    if (!c.env.DB) {
      return c.json({ error: 'D1 not bound' }, 503);
    }
    const workspaceId = c.req.param('ws');
    const meetingId = c.req.param('m');
    const row = await c.env.DB.prepare(
      'SELECT id, title, workspace_id FROM meetings WHERE id = ?1 AND workspace_id = ?2'
    )
      .bind(meetingId, workspaceId)
      .first();
    const m = row as { id: string; title: string | null; workspace_id: string } | null;
    if (!m) {
      return c.json({ error: 'Meeting not found' }, 404);
    }
    await next();
  },
  upgradeWebSocket((c) => {
    return {
      onMessage(evt, ws) {
        if (typeof evt.data !== 'string') {
          return;
        }
        const mId = c.req.param('m');
        const wId = c.req.param('ws');
        let raw: unknown;
        try {
          raw = JSON.parse(evt.data) as unknown;
        } catch {
          const err = { kind: 'error' as const, code: 'parse', message: 'Invalid JSON' };
          ws.send(JSON.stringify(err));
          return;
        }
        const clientParsed = agentClientMessageSchema.safeParse(raw);
        if (clientParsed.success) {
          const v = clientParsed.data;
          if (v.meetingId !== mId || v.workspaceId !== wId) {
            const err = { kind: 'error' as const, code: 'context', message: 'meeting/workspace mismatch' };
            ws.send(JSON.stringify(err));
            return;
          }
          const token = { kind: 'token' as const, value: `Echo: ${v.text}` };
          const done = { kind: 'done' as const, id: crypto.randomUUID() };
          ws.send(JSON.stringify(agentServerMessageSchema.parse(token)));
          ws.send(JSON.stringify(agentServerMessageSchema.parse(done)));
          return;
        }
        const err = { kind: 'error' as const, code: 'shape', message: 'Expected user message' };
        ws.send(JSON.stringify(err));
      },
    };
  })
);

export { app as agentWsRoutes };
