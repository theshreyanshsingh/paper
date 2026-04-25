import { Hono } from 'hono';
import { z } from 'zod';
import { parseDomainEvent } from '@paper/shared';
import { requireInternal } from '../middleware/internal-auth';
import { lpushDomainEvent } from '../lib/upstash-enqueue';
import type { PaperBindings } from '../types';

const app = new Hono<{ Bindings: PaperBindings }>();

/** Jobs: resolve `userId` → email for Resend (D1 is source of truth for users). */
app.get('/users/:userId', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const userId = c.req.param('userId');
  const u = await c.env.DB.prepare('SELECT id, email FROM users WHERE id = ?1')
    .bind(userId)
    .first<{ id: string; email: string }>();
  if (!u) {
    return c.json({ error: 'User not found' }, 404);
  }
  return c.json({ id: u.id, email: u.email });
});

/**
 * LPUSH a domain event to Redis. Requires Upstash env (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`)
 * in production, or set them in `.dev.vars` for `wrangler dev` when testing with remote Redis.
 * Local all-in-Docker: run the jobs `enqueue` HTTP (see @paper/jobs) instead, or use Upstash free tier.
 */
app.post('/queue', requireInternal, async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const parsed = parseDomainEvent(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid domain event', details: parsed.error.flatten() }, 400);
  }
  const ev = parsed.data;
  const r = await lpushDomainEvent(c.env, ev);
  if (!r.configured) {
    return c.json(
      {
        error: 'Redis REST not configured',
        hint: 'Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or use jobs HTTP enqueue in dev',
      },
      503
    );
  }
  if (!r.ok) {
    return c.json({ error: 'enqueue failed', details: r.error }, 500);
  }
  return c.json({ ok: true });
});

const emailRecordSchema = z.object({
  meetingId: z.string().min(1),
  userId: z.string().min(1),
  kind: z.enum(['transcript_ready']),
  idempotencyKey: z.string().min(1),
  resendMessageId: z.string().optional(),
});

/** True if this idempotency key already has a delivery row (jobs skip Resend). */
app.get('/email-delivery/by-key/:idempotencyKey', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const key = c.req.param('idempotencyKey');
  const row = await c.env.DB.prepare('SELECT id FROM email_delivery_log WHERE idempotency_key = ?1')
    .bind(key)
    .first<{ id: string }>();
  return c.json({ delivered: !!row });
});

/** Record a sent message (after Resend) for idempotency. */
app.post('/email-delivery/record', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const raw: unknown = await c.req.json();
  const p = emailRecordSchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO email_delivery_log (id, meeting_id, user_id, kind, idempotency_key, resend_message_id, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
  )
    .bind(id, b.meetingId, b.userId, b.kind, b.idempotencyKey, b.resendMessageId ?? null, now)
    .run();
  return c.json({ ok: true });
});

/** R2 object upload (internal only). Path key is the full object key in the bucket. */
app.put('/r2/:key{.+}', requireInternal, async (c) => {
  const key = c.req.param('key');
  const body = c.req.raw.body;
  if (body == null) {
    return c.json({ error: 'Empty body' }, 400);
  }
  await c.env.AUDIO_BUCKET.put(key, body, {
    httpMetadata: c.req.header('content-type') ? { contentType: c.req.header('content-type')! } : undefined,
  });
  return c.json({ ok: true, key });
});

export { app as internalRoutes };
