import type { MiddlewareHandler } from 'hono';
import type { PaperBindings } from '../types';

/**
 * Asserts that `:ws` in the path exists in D1 so meeting routes cannot be probed
 * for arbitrary workspace ids.
 */
export const withWorkspace: MiddlewareHandler<{ Bindings: PaperBindings }> = async (c, next) => {
  const m = c.req.param('ws');
  if (!m) {
    return next();
  }
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const row = await c.env.DB.prepare('SELECT id FROM workspaces WHERE id = ?1')
    .bind(m)
    .first<{ id: string }>();
  if (!row) {
    return c.json({ error: 'Workspace not found' }, 404);
  }
  await next();
};
