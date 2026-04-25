import { createMiddleware } from 'hono/factory';

export const requestId = createMiddleware(async (c, next) => {
  const id = c.req.header('X-Request-Id') ?? crypto.randomUUID();
  await next();
  c.header('X-Request-Id', id);
});
