import type { MiddlewareHandler } from 'hono';
import type { PaperBindings } from '../types';

/** `X-Paper-Internal: <PAPER_INTERNAL_SECRET>` — jobs / queue workers only. */
export const requireInternal: MiddlewareHandler<{ Bindings: PaperBindings }> = async (c, next) => {
  const want = c.env.PAPER_INTERNAL_SECRET;
  if (!want) {
    return c.json({ error: 'PAPER_INTERNAL_SECRET is not configured on the Worker' }, 503);
  }
  const got = c.req.header('X-Paper-Internal') ?? c.req.header('x-paper-internal');
  if (got !== want) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  await next();
};
