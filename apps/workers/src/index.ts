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
    origin: (origin) => origin ?? '*',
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

export default { fetch: app.fetch };
