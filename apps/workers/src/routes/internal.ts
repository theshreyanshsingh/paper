import { Hono } from 'hono';
import { z } from 'zod';
import { parseDomainEvent } from '@paper/shared';
import { requireInternal } from '../middleware/internal-auth';
import { ensureD1UserForWeb } from '../lib/ensure-d1-user';
import { sendAuthEmail } from '../lib/auth-email';
import { lpushDomainEvent } from '../lib/upstash-enqueue';
import type { PaperBindings } from '../types';

const app = new Hono<{ Bindings: PaperBindings }>();

const ensureUserBodySchema = z.object({
  webUserId: z.string().min(1).max(128),
  email: z.string().email(),
  name: z.string().max(256).nullable().optional(),
});

const authMailBodySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('otp_code'),
    to: z.string().email(),
    code: z.string().length(6),
  }),
  z.object({
    kind: z.literal('welcome'),
    to: z.string().email(),
    name: z.string().max(256).nullable().optional(),
  }),
  z.object({
    kind: z.literal('sign_in_activity'),
    to: z.string().email(),
    name: z.string().max(256).nullable().optional(),
    provider: z.enum(['email', 'google', 'github']),
    occurredAt: z.string().datetime().optional(),
  }),
]);

/** Next.js: map logged-in `web_users` to D1 and return workspace for extension token minting. */
app.post('/extension/ensure-user', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = ensureUserBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const out = await ensureD1UserForWeb({
    db: c.env.DB,
    webUserId: b.webUserId,
    email: b.email,
    name: b.name ?? null,
  });
  return c.json(out);
});

/** Web auth mail delivery owned by the Worker backend (OTP, welcome, sign-in activity). */
app.post('/mail/auth', requireInternal, async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const parsed = authMailBodySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  try {
    const sent = await sendAuthEmail(c.env, parsed.data);
    return c.json({ ok: true, skipped: 'skipped' in sent });
  } catch (error) {
    return c.json(
      { error: 'Could not send auth mail', details: error instanceof Error ? error.message : String(error) },
      502
    );
  }
});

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

const completeSttBody = z.object({
  recordingId: z.string().min(1),
  at: z.number().int().optional(),
});

/** Jobs: mark recording as ready after STT has written segments. */
app.post('/recording/complete-stt', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const raw: unknown = await c.req.json();
  const p = completeSttBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const at = p.data.at ?? Math.floor(Date.now() / 1000);
  await c.env.DB.prepare('UPDATE recordings SET status = ?1, updated_at = ?2 WHERE id = ?3')
    .bind('ready', at, p.data.recordingId)
    .run();
  return c.json({ ok: true });
});

const recordingLookupBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
});

const recordingListBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  limit: z.number().int().min(1).max(100).optional(),
});

/** Next.js: list recordings for the logged-in web user. */
app.post('/recording/list', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingListBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await c.env.DB.prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(b.webUserId)
    .first<{ d1_user_id: string }>();
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const rows = await c.env.DB.prepare(
    `SELECT
       r.id, r.title, r.source_tab_title, r.source_url, r.status, r.capture_mode,
       r.expected_parts, r.uploaded_parts, r.started_at, r.ended_at, r.created_at,
       COUNT(s.id) as transcript_segment_count
     FROM recordings r
     LEFT JOIN recording_transcript_segments s ON s.recording_id = r.id
     WHERE r.workspace_id = ?1 AND r.user_id = ?2
     GROUP BY r.id
     ORDER BY COALESCE(r.started_at, r.created_at) DESC
     LIMIT ?3`
  )
    .bind(b.workspaceId, map.d1_user_id, b.limit ?? 50)
    .all<{
      id: string;
      title: string | null;
      source_tab_title: string | null;
      source_url: string | null;
      status: string;
      capture_mode: string;
      expected_parts: number | null;
      uploaded_parts: number;
      started_at: number | null;
      ended_at: number | null;
      created_at: number;
      transcript_segment_count: number;
    }>();
  return c.json({
    recordings: (rows.results ?? []).map((r) => ({
      id: r.id,
      title: r.title,
      sourceTabTitle: r.source_tab_title,
      sourceUrl: r.source_url,
      status: r.status,
      captureMode: r.capture_mode,
      expectedParts: r.expected_parts,
      uploadedParts: r.uploaded_parts,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      createdAt: r.created_at,
      transcriptSegmentCount: r.transcript_segment_count,
    })),
  });
});

/** Next.js: fetch status for a logged-in user without an extension token. */
app.post('/recording/lookup', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingLookupBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await c.env.DB.prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(b.webUserId)
    .first<{ d1_user_id: string }>();
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const r = await c.env.DB.prepare(
    'SELECT id, user_id, title, source_tab_title, source_url, status, r2_prefix, expected_parts, uploaded_parts, started_at, ended_at, capture_mode, created_at FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(b.recordingId, b.workspaceId)
    .first<{
      id: string;
      user_id: string;
      title: string | null;
      source_tab_title: string | null;
      source_url: string | null;
      status: string;
      r2_prefix: string | null;
      expected_parts: number | null;
      uploaded_parts: number;
      started_at: number | null;
      ended_at: number | null;
      capture_mode: string;
      created_at: number;
    }>();
  if (!r || r.user_id !== map.d1_user_id) {
    return c.json({ error: 'Not found' }, 404);
  }
  const segments = await c.env.DB.prepare(
    `SELECT id, sequence, start_ms, end_ms, text, speaker_label, stt_model, created_at
     FROM recording_transcript_segments
     WHERE recording_id = ?1
     ORDER BY sequence ASC
     LIMIT 500`
  )
    .bind(r.id)
    .all<{
      id: string;
      sequence: number;
      start_ms: number;
      end_ms: number;
      text: string;
      speaker_label: string | null;
      stt_model: string | null;
      created_at: number;
    }>();
  return c.json({
    id: r.id,
    title: r.title,
    sourceTabTitle: r.source_tab_title,
    sourceUrl: r.source_url,
    status: r.status,
    r2Prefix: r.r2_prefix,
    expectedParts: r.expected_parts,
    uploadedParts: r.uploaded_parts,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    captureMode: r.capture_mode,
    createdAt: r.created_at,
    transcriptSegments: (segments.results ?? []).map((s) => ({
      id: s.id,
      sequence: s.sequence,
      startMs: s.start_ms,
      endMs: s.end_ms,
      text: s.text,
      speakerLabel: s.speaker_label,
      sttModel: s.stt_model,
      createdAt: s.created_at,
    })),
  });
});

export { app as internalRoutes };
