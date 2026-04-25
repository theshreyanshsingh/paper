import type { MiddlewareHandler } from 'hono';
import { verifyExtensionJwt } from '../lib/verify-extension-jwt';
import type { PaperExtensionTokenPayload } from '@paper/shared';
import type { PaperBindings } from '../types';

function getBearerToken(c: { req: { header: (n: string) => string | undefined; query: (n: string) => string | undefined } }):
  | string
  | undefined {
  const auth = c.req.header('Authorization') ?? c.req.header('authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return c.req.query('access_token')?.trim() || undefined;
}

export type ExtAuthVariables = { ext: PaperExtensionTokenPayload };

/**
 * Verifies `Authorization: Bearer` or `?access_token=` (for EventSource) against `PAPER_EXTENSION_JWT_SECRET`.
 * Enforces `wid` matches `:ws` and user is a workspace member in D1.
 */
export const requireExtensionAuth: MiddlewareHandler<{
  Bindings: PaperBindings;
  Variables: ExtAuthVariables;
}> = async (c, next) => {
  const token = getBearerToken(c);
  if (!token) {
    return c.json({ error: 'Unauthorized', hint: 'Send Authorization: Bearer or access_token' }, 401);
  }
  const secret = c.env.PAPER_EXTENSION_JWT_SECRET;
  if (!secret) {
    return c.json({ error: 'PAPER_EXTENSION_JWT_SECRET is not configured' }, 503);
  }
  let ext: PaperExtensionTokenPayload;
  try {
    ext = await verifyExtensionJwt(token, secret);
  } catch {
    return c.json({ error: 'Invalid or expired token' }, 401);
  }
  const workspaceId = c.req.param('ws');
  if (workspaceId && ext.wid !== workspaceId) {
    return c.json({ error: 'Workspace mismatch' }, 403);
  }
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const targetWs = workspaceId ?? ext.wid;
  const row = await c.env.DB.prepare(
    'SELECT 1 as ok FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2 LIMIT 1'
  )
    .bind(targetWs, ext.sub)
    .first<{ ok: number }>();
  if (!row) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  c.set('ext', ext);
  await next();
};
