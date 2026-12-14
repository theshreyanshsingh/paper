import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { health } from './routes/health';
import { createV1 } from './routes/v1';
import { requestId } from './middleware/request-id';
import { reconcileRecordings } from './lib/recording-reconcile';
import { processPendingR2Deletes } from './lib/r2-delete-outbox';
import { runWeeklyDigestTick } from './lib/weekly-digest';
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

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((err, c) => {
  const requestId = c.res.headers.get('X-Request-Id') ?? c.req.header('X-Request-Id') ?? undefined;
  console.error('[worker] unhandled error', { path: c.req.path, method: c.req.method, requestId }, err);
  return c.json({ error: 'Internal error', ...(requestId ? { requestId } : {}) }, 500);
});

export default {
  fetch: app.fetch,
  /**
   * Cron (see `[triggers]` in wrangler.toml): re-drive recordings stuck in uploading/processing,
   * drain the R2 delete outbox, and enqueue weekly digests (Saturday 18:00 local per user).
   */
  async scheduled(_controller: ScheduledController, env: PaperBindings, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      reconcileRecordings(env).catch((e) => {
        console.error('[reconcile] failed', e);
      })
    );
    ctx.waitUntil(
      processPendingR2Deletes(env).catch((e) => {
        console.error('[r2-cleanup] failed', e);
      })
    );
    ctx.waitUntil(
      runWeeklyDigestTick(env).catch((e) => {
        console.error('[weekly-digest] tick failed', e);
      })
    );
  },
};
