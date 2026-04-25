import { Hono } from 'hono';

type B = { PAPER_VERSION?: string };

export const health = new Hono<{ Bindings: B }>();

health.get('/', (c) => {
  const v = c.env.PAPER_VERSION ?? '0';
  return c.json({ status: 'ok', version: v });
});
