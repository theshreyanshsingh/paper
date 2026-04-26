import { Hono } from 'hono';
import { z } from 'zod';
import { recordingTranscriptionRequestedSchema } from '@paper/shared';
import { requireExtensionAuth, type ExtAuthVariables } from '../middleware/extension-auth';
import { lpushDomainEvent } from '../lib/enqueue-via-http';
import { hasWritableR2Storage, putR2Object } from '../lib/r2-put';
import type { PaperBindings } from '../types';

const startBodySchema = z.object({
  captureMode: z.enum(['audio', 'video']),
  sourceType: z.enum(['tab', 'window', 'screen', 'other']).optional(),
  title: z.string().max(512).optional().nullable(),
  sourceTabTitle: z.string().max(512).optional().nullable(),
  sourceUrl: z.string().max(2048).optional().nullable(),
});

const finalizeBodySchema = z.object({
  expectedParts: z.number().int().min(0).max(100_000),
});

const app = new Hono<{ Bindings: PaperBindings; Variables: ExtAuthVariables }>();

app.post('/workspaces/:ws/recordings/start', requireExtensionAuth, async (c) => {
  if (!c.env.DB || !hasWritableR2Storage(c.env)) {
    return c.json({ error: 'Storage not bound' }, 503);
  }
  const ext = c.get('ext');
  const workspaceId = c.req.param('ws');
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = startBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const r2Prefix = `recordings/${workspaceId}/${id}`;
  const appBase = (c.env.PAPER_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  await c.env.DB.prepare(
    `INSERT INTO recordings
     (id, workspace_id, user_id, title, source_type, source_tab_title, source_url, capture_mode, status, r2_prefix, expected_parts, uploaded_parts, started_at, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'uploading', ?9, NULL, 0, ?10, ?10, ?10)`
  )
    .bind(
      id,
      workspaceId,
      ext.sub,
      b.title ?? null,
      b.sourceType ?? 'tab',
      b.sourceTabTitle ?? null,
      b.sourceUrl ?? null,
      b.captureMode,
      r2Prefix,
      now
    )
    .run();
  return c.json({
    recordingId: id,
    r2Prefix,
    chunkMs: 4_000,
    recordingPageUrl: `${appBase}/w/${encodeURIComponent(workspaceId)}/recordings/${id}`,
  });
});

app.put('/workspaces/:ws/recordings/:rid/parts/:part', requireExtensionAuth, async (c) => {
  if (!c.env.DB || !hasWritableR2Storage(c.env)) {
    return c.json({ error: 'Storage not bound' }, 503);
  }
  const ext = c.get('ext');
  const workspaceId = c.req.param('ws');
  const rid = c.req.param('rid');
  const part = Number(c.req.param('part'));
  if (!Number.isInteger(part) || part < 0) {
    return c.json({ error: 'Invalid part' }, 400);
  }
  const row = await c.env.DB.prepare(
    'SELECT id, user_id, r2_prefix, workspace_id FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(rid, workspaceId)
    .first<{ id: string; user_id: string; r2_prefix: string | null; workspace_id: string }>();
  if (!row || row.user_id !== ext.sub) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (!row.r2_prefix) {
    return c.json({ error: 'Missing r2 prefix' }, 500);
  }
  const key = `${row.r2_prefix}/part-${String(part).padStart(5, '0')}.webm`;
  const body = c.req.raw.body;
  if (body == null) {
    return c.json({ error: 'Empty body' }, 400);
  }
  const buf = await new Response(body).arrayBuffer();
  const size = buf.byteLength;
  const checksum = c.req.header('x-paper-part-sha256') ?? c.req.header('X-Paper-Part-Sha256') ?? null;
  const contentType = c.req.header('content-type') ?? 'application/octet-stream';
  await putR2Object(c.env, key, buf, { contentType });
  const now = Math.floor(Date.now() / 1000);
  const partId = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO recording_parts (id, recording_id, part_index, r2_key, size_bytes, checksum, upload_status, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'uploaded', ?7)
     ON CONFLICT (recording_id, part_index) DO UPDATE SET
       r2_key = excluded.r2_key,
       size_bytes = excluded.size_bytes,
       checksum = excluded.checksum,
       upload_status = 'uploaded'`
  )
    .bind(partId, rid, part, key, size, checksum, now)
    .run();
  await c.env.DB.prepare(
    `UPDATE recordings SET uploaded_parts = (SELECT COUNT(*) FROM recording_parts WHERE recording_id = ?1 AND upload_status = 'uploaded'),
     updated_at = ?2
     WHERE id = ?1`
  )
    .bind(rid, now)
    .run();
  return c.json({ ok: true, r2Key: key, partIndex: part, sizeBytes: size, checksum });
});

app.post('/workspaces/:ws/recordings/:rid/finalize', requireExtensionAuth, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const ext = c.get('ext');
  const workspaceId = c.req.param('ws');
  const rid = c.req.param('rid');
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = finalizeBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const rec = await c.env.DB.prepare(
    'SELECT id, user_id, r2_prefix, uploaded_parts FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(rid, workspaceId)
    .first<{
      id: string;
      user_id: string;
      r2_prefix: string | null;
      uploaded_parts: number;
    }>();
  if (!rec || rec.user_id !== ext.sub) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (rec.uploaded_parts < p.data.expectedParts) {
    return c.json(
      {
        error: 'Upload incomplete',
        uploadedParts: rec.uploaded_parts,
        expectedParts: p.data.expectedParts,
      },
      409
    );
  }
  if (!rec.r2_prefix) {
    return c.json({ error: 'Missing r2 prefix' }, 500);
  }
  const now = Math.floor(Date.now() / 1000);
  const ev = recordingTranscriptionRequestedSchema.safeParse({
    type: 'recording.transcription.requested',
    workspaceId,
    recordingId: rid,
    r2Prefix: rec.r2_prefix,
    idempotencyKey: `rec-tx-${rid}`,
    occurredAt: new Date().toISOString(),
  });
  if (!ev.success) {
    return c.json({ error: 'event' }, 500);
  }
  const q = await lpushDomainEvent(c.env, ev.data);

  // No enqueue bridge (`PAPER_ENQUEUE_BASE_URL`): parts are already in R2 — still complete the row as successful (no 503 / no `failed`).
  if (!q.configured) {
    await c.env.DB.prepare(
      'UPDATE recordings SET status = ?1, expected_parts = ?2, ended_at = ?3, updated_at = ?3 WHERE id = ?4'
    )
      .bind('ready', p.data.expectedParts, now, rid)
      .run();
    return c.json({
      ok: true,
      enqueue: {
        skipped: true,
        reason:
          q.error ??
          'Set PAPER_ENQUEUE_BASE_URL (e.g. http://127.0.0.1:8790) and run apps/jobs with PAPER_ENQUEUE_HTTP_PORT=8790',
      },
    });
  }

  if (!q.ok) {
    await c.env.DB.prepare('UPDATE recordings SET status = ?1, expected_parts = ?2, ended_at = ?3, updated_at = ?3 WHERE id = ?4')
      .bind('failed', p.data.expectedParts, now, rid)
      .run();
    return c.json({ error: 'Transcription enqueue failed', enqueue: q }, 500);
  }

  await c.env.DB.prepare(
    'UPDATE recordings SET status = ?1, expected_parts = ?2, ended_at = ?3, updated_at = ?3 WHERE id = ?4'
  )
    .bind('processing', p.data.expectedParts, now, rid)
    .run();
  return c.json({ ok: true, enqueue: q });
});

app.post('/workspaces/:ws/recordings/:rid/abort', requireExtensionAuth, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const ext = c.get('ext');
  const workspaceId = c.req.param('ws');
  const rid = c.req.param('rid');
  const rec = await c.env.DB.prepare('SELECT id, user_id FROM recordings WHERE id = ?1 AND workspace_id = ?2')
    .bind(rid, workspaceId)
    .first<{ id: string; user_id: string }>();
  if (!rec || rec.user_id !== ext.sub) {
    return c.json({ error: 'Not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare('UPDATE recordings SET status = ?1, ended_at = ?2, updated_at = ?2 WHERE id = ?3')
    .bind('aborted', now, rid)
    .run();
  return c.json({ ok: true });
});

app.get('/workspaces/:ws/recordings/:rid/status', requireExtensionAuth, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const ext = c.get('ext');
  const workspaceId = c.req.param('ws');
  const rid = c.req.param('rid');
  const r = await c.env.DB.prepare(
    'SELECT id, status, r2_prefix, expected_parts, uploaded_parts, started_at, ended_at, capture_mode, created_at FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(rid, workspaceId)
    .first<{
      id: string;
      status: string;
      r2_prefix: string | null;
      expected_parts: number | null;
      uploaded_parts: number;
      started_at: number | null;
      ended_at: number | null;
      capture_mode: string;
      created_at: number;
    }>();
  if (!r) {
    return c.json({ error: 'Not found' }, 404);
  }
  const owner = await c.env.DB.prepare('SELECT user_id FROM recordings WHERE id = ?1')
    .bind(rid)
    .first<{ user_id: string }>();
  if (!owner || owner.user_id !== ext.sub) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  return c.json({
    id: r.id,
    status: r.status,
    r2Prefix: r.r2_prefix,
    expectedParts: r.expected_parts,
    uploadedParts: r.uploaded_parts,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    captureMode: r.capture_mode,
    createdAt: r.created_at,
  });
});

export { app as recordingsRoutes };
