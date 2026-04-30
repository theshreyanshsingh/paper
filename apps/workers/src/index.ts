import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { health } from './routes/health';
import { createV1 } from './routes/v1';
import { requestId } from './middleware/request-id';
import type { PaperBindings } from './types';

const app = new Hono<{ Bindings: PaperBindings }>();

app.use('*', requestId);
app.use(
  '*',
  cors({
    // Use `origin || '*'` so requests without an `Origin` header (e.g. some favicon loads)
    // still get a valid ACAO value; `'' ?? '*'` stays empty and skips the header entirely.
    origin: (origin) => origin || '*',
    allowHeaders: [
      'Content-Type',
      'Last-Event-ID',
      'X-Request-Id',
      'X-Workspace-Id',
      'X-Paper-Internal',
      'Authorization',
    ],
    exposeHeaders: ['X-Request-Id'],
  })
);

app.route('/healthz', health);
app.route('/v1', createV1());

// Browsers hit `/` and `/favicon.ico` even on API hosts; explicit handlers avoid relying on
// not-found fallbacks that have surfaced as Worker exceptions on Cloudflare for some requests.
app.get('/', (c) =>
  c.json({
    service: 'paper-api',
    healthz: '/healthz',
    v1: '/v1',
  })
);
app.get('/favicon.ico', () => new Response(null, { status: 204 }));

export default { fetch: app.fetch };
