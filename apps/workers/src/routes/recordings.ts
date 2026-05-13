import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { recordingTranscriptionRequestedSchema, recordingPartTranscriptionQueuedSchema, MAX_RECORDING_PARTICIPANT_EMAILS, browserSpeechPutBodySchema, serializeBrowserSpeechForDatabase, BROWSER_SPEECH_D1_INLINE_MAX_BYTES, browserSpeechR2ObjectKey, MAX_BROWSER_SPEECH_R2_BODY_BYTES } from '@paper/shared';
import { requireExtensionAuth, type ExtAuthVariables } from '../middleware/extension-auth';
import { lpushDomainEvent } from '../lib/enqueue-via-http';
import { scheduleMergeInWaitUntil } from '../lib/recording-merge';
import { hasWritableR2Storage, putR2Object } from '../lib/r2-put';
import { transcribeWebmChunkWithOpenRouter } from '../lib/openrouter-tab-stt-chunk';
import type { PaperBindings } from '../types';

function getExecutionContext(c: Context): ExecutionContext | undefined {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

const startBodySchema = z.object({
  captureMode: z.enum(['audio', 'video']),
  sourceType: z.enum(['tab', 'window', 'screen', 'other']).optional(),
  title: z.string().max(512).optional().nullable(),
  sourceTabTitle: z.string().max(512).optional().nullable(),
  sourceUrl: z.string().max(2048).optional().nullable(),
  participantEmails: z.array(z.string().max(320)).max(MAX_RECORDING_PARTICIPANT_EMAILS).optional(),
});

const MAX_CAPTURE_SEC = 7 * 24 * 60 * 60;

const finalizeBodySchema = z.object({
  expectedParts: z.number().int().min(0).max(100_000),
  /**
   * Client (offscreen MediaRecorder) wall times — closer to real capture than API start vs finalize server time.
   * When both set and valid, overwrites D1 `started_at` / `ended_at` and STT `recordingWallClockSec`.
   */
  captureStartedAtSec: z.number().int().min(0).optional(),
  captureEndedAtSec: z.number().int().min(0).optional(),
});

const app = new Hono<{ Bindings: PaperBindings; Variables: ExtAuthVariables }>();

async function participantEmailsAllowedForUser(
  db: NonNullable<PaperBindings['DB']>,
  userId: string
): Promise<boolean> {
  const row = await db
    .prepare('SELECT participant_emails_enabled FROM user_preferences WHERE user_id = ?1')
    .bind(userId)
    .first<{ participant_emails_enabled: number | null }>();
  return row?.participant_emails_enabled !== 0;
}

app.get('/me/extension-preferences', requireExtensionAuth, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const ext = c.get('ext');
  const participantEmailsEnabled = await participantEmailsAllowedForUser(c.env.DB, ext.sub);
  return c.json({ participantEmailsEnabled });
});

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

  const rawParticipants = b.participantEmails ?? [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of rawParticipants) {
    const trimmed = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!trimmed) continue;
    const parsed = z.string().email().safeParse(trimmed);
    if (!parsed.success) continue;
    if (seen.has(parsed.data)) continue;
    seen.add(parsed.data);
    normalized.push(parsed.data);
  }
  const ownerRow = await c.env.DB.prepare('SELECT lower(trim(email)) AS le FROM users WHERE id = ?1')
    .bind(ext.sub)
    .first<{ le: string }>();
  const ownerLe = ownerRow?.le?.trim().toLowerCase() ?? '';
  if (await participantEmailsAllowedForUser(c.env.DB, ext.sub)) {
    for (const email of normalized) {
      if (email === ownerLe) continue;
      const invId = crypto.randomUUID();
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO recording_participant_invites (id, recording_id, email, notify_sent_at, created_at)
         VALUES (?1, ?2, ?3, NULL, ?4)`
      )
        .bind(invId, id, email, now)
        .run();
    }
  }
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
  const partEv = recordingPartTranscriptionQueuedSchema.safeParse({
    type: 'recording.part.transcription.queued',
    workspaceId,
    recordingId: rid,
    partIndex: part,
    r2ObjectKey: key,
    idempotencyKey: `rec-${rid}-part-${part}`,
    occurredAt: new Date().toISOString(),
    ...(c.env.OPENROUTER_STT_MODEL?.trim()
      ? { openRouterSttModel: c.env.OPENROUTER_STT_MODEL.trim().slice(0, 160) }
      : {}),
  });
  if (partEv.success) {
    const q = await lpushDomainEvent(c.env, partEv.data);
    if (!q.ok && q.configured) {
      console.warn('[recordings] part STT enqueue failed', rid, part, q.error);
    }
  }
  return c.json({ ok: true, r2Key: key, partIndex: part, sizeBytes: size, checksum });
});

app.put('/workspaces/:ws/recordings/:rid/browser-speech', requireExtensionAuth, async (c) => {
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
  const p = browserSpeechPutBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const row = await c.env.DB.prepare(
    'SELECT id, user_id FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(rid, workspaceId)
    .first<{ id: string; user_id: string }>();
  if (!row || row.user_id !== ext.sub) {
    return c.json({ error: 'Not found' }, 404);
  }
  const stored = serializeBrowserSpeechForDatabase(p.data);
  if (stored.length > BROWSER_SPEECH_D1_INLINE_MAX_BYTES) {
    return c.json(
      {
        error: 'browser_speech too large for D1',
        hint: 'Use PUT .../browser-speech-r2 for this payload size',
      },
      413
    );
  }
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    'UPDATE recordings SET browser_speech_raw = ?1, browser_speech_r2_key = NULL, updated_at = ?2 WHERE id = ?3 AND workspace_id = ?4'
  )
    .bind(stored, now, rid, workspaceId)
    .run();
  return c.json({ ok: true });
});

app.put('/workspaces/:ws/recordings/:rid/browser-speech-r2', requireExtensionAuth, async (c) => {
  if (!c.env.DB || !hasWritableR2Storage(c.env)) {
    return c.json({ error: 'Storage not bound' }, 503);
  }
  const ext = c.get('ext');
  const workspaceId = c.req.param('ws');
  const rid = c.req.param('rid');
  const row = await c.env.DB.prepare(
    'SELECT id, user_id, r2_prefix FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(rid, workspaceId)
    .first<{ id: string; user_id: string; r2_prefix: string | null }>();
  if (!row || row.user_id !== ext.sub) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (!row.r2_prefix) {
    return c.json({ error: 'Missing r2 prefix' }, 500);
  }
  const bodyBuf = await new Response(c.req.raw.body).arrayBuffer();
  if (bodyBuf.byteLength < 1) {
    return c.json({ error: 'Empty body' }, 400);
  }
  if (bodyBuf.byteLength > MAX_BROWSER_SPEECH_R2_BODY_BYTES) {
    return c.json({ error: 'browser-speech body too large' }, 413);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyBuf)) as unknown;
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = browserSpeechPutBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const canonical = serializeBrowserSpeechForDatabase(p.data);
  const encoded = new TextEncoder().encode(canonical);
  if (encoded.byteLength > MAX_BROWSER_SPEECH_R2_BODY_BYTES) {
    return c.json({ error: 'canonical browser-speech exceeds max size' }, 413);
  }
  const objectKey = browserSpeechR2ObjectKey(row.r2_prefix);
  await putR2Object(c.env, objectKey, encoded, { contentType: 'application/json; charset=utf-8' });
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    'UPDATE recordings SET browser_speech_r2_key = ?1, browser_speech_raw = NULL, updated_at = ?2 WHERE id = ?3 AND workspace_id = ?4'
  )
    .bind(objectKey, now, rid, workspaceId)
    .run();
  return c.json({ ok: true, r2Key: objectKey });
});

/**
 * Extension offscreen: transcribe one tab-audio MediaRecorder chunk (~4s WebM) while `status = uploading`.
 * Drives live YouTube / tab-audio lines into the same browser-speech buffer as Web Speech (mic).
 */
app.post('/workspaces/:ws/recordings/:rid/live-tab-stt', requireExtensionAuth, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  if (!c.env.OPENROUTER_API_KEY?.trim()) {
    return c.json({ error: 'Live tab STT requires OPENROUTER_API_KEY' }, 503);
  }
  const ext = c.get('ext');
  const workspaceId = c.req.param('ws');
  const rid = c.req.param('rid');
  const partRaw = c.req.query('part') ?? '0';
  const partIndex = Number(partRaw);
  if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex > 500_000) {
    return c.json({ error: 'Invalid part' }, 400);
  }
  const rec = await c.env.DB.prepare(
    'SELECT id, user_id, status FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(rid, workspaceId)
    .first<{ id: string; user_id: string; status: string }>();
  if (!rec || rec.user_id !== ext.sub) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (rec.status !== 'uploading') {
    return c.json({ error: 'Recording is not actively capturing' }, 409);
  }
  const body = c.req.raw.body;
  if (body == null) {
    return c.json({ error: 'Empty body' }, 400);
  }
  const buf = await new Response(body).arrayBuffer();
  if (buf.byteLength < 1) {
    return c.json({ error: 'Empty audio' }, 400);
  }
  if (buf.byteLength > 6 * 1024 * 1024) {
    return c.json({ error: 'Chunk too large' }, 413);
  }
  try {
    const textRaw = await transcribeWebmChunkWithOpenRouter(c.env, buf);
    const text = textRaw.trim();
    if (!text || /^\(?no speech detected\)?\.?$/i.test(text)) {
      return c.json({ ok: true, text: '', partIndex });
    }
    return c.json({ ok: true, text, partIndex });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('[live-tab-stt]', rid, partIndex, msg.slice(0, 240));
    return c.json({ error: 'STT failed', detail: msg.slice(0, 500) }, 502);
  }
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
    'SELECT id, user_id, r2_prefix, uploaded_parts, started_at, ended_at FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(rid, workspaceId)
    .first<{
      id: string;
      user_id: string;
      r2_prefix: string | null;
      uploaded_parts: number;
      started_at: number | null;
      ended_at: number | null;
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
  const a = p.data.captureStartedAtSec;
  const b = p.data.captureEndedAtSec;
  /**
   * `b > a` would reject sub‑second / same-second captures after client uses second precision.
   * `b` may be at or slightly after server `now` if the device clock is ahead; cap extreme skew.
   */
  const clientOk =
    typeof a === 'number' &&
    typeof b === 'number' &&
    b >= a &&
    b - a <= MAX_CAPTURE_SEC &&
    a <= now + 120 &&
    b <= now + 300;
  const wallClockSec: number | undefined = clientOk
    ? b - a
    : rec.started_at != null && now > rec.started_at
      ? Math.min(now - rec.started_at, MAX_CAPTURE_SEC)
      : undefined;
  const startAtSec = clientOk ? a : (rec.started_at ?? now);
  const endAtSec = clientOk ? b : now;
  const ev = recordingTranscriptionRequestedSchema.safeParse({
    type: 'recording.transcription.requested',
    workspaceId,
    recordingId: rid,
    r2Prefix: rec.r2_prefix,
    idempotencyKey: `rec-tx-${rid}`,
    occurredAt: new Date().toISOString(),
    expectedParts: p.data.expectedParts,
    ...(wallClockSec != null ? { recordingWallClockSec: wallClockSec } : {}),
  });
  if (!ev.success) {
    return c.json({ error: 'event' }, 500);
  }
  const q = await lpushDomainEvent(c.env, ev.data);

  const afterFinalizeDb = () => {
    if (hasWritableR2Storage(c.env) && p.data.expectedParts > 0) {
      scheduleMergeInWaitUntil(getExecutionContext(c), c.env, c.env.DB, {
        recordingId: rid,
        r2Prefix: rec.r2_prefix!,
        expectedParts: p.data.expectedParts,
      });
    }
  };

  // No enqueue bridge (`PAPER_ENQUEUE_BASE_URL`): parts are already in R2 — still complete the row as successful (no 503 / no `failed`).
  if (!q.configured) {
    await c.env.DB.prepare(
      'UPDATE recordings SET status = ?1, expected_parts = ?2, started_at = ?3, ended_at = ?4, updated_at = ?5 WHERE id = ?6'
    )
      .bind('ready', p.data.expectedParts, startAtSec, endAtSec, now, rid)
      .run();
    afterFinalizeDb();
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
    // R2 is complete; only the jobs HTTP bridge (→ Redis) failed. Do not 500: the client would
    // think finalize failed. Mark upload complete; operator can fix REDIS / jobs and re-drive STT.
    console.error('[recordings/finalize] enqueue failed', { recordingId: rid, error: q.error });
    await c.env.DB.prepare(
      'UPDATE recordings SET status = ?1, expected_parts = ?2, started_at = ?3, ended_at = ?4, updated_at = ?5 WHERE id = ?6'
    )
      .bind('ready', p.data.expectedParts, startAtSec, endAtSec, now, rid)
      .run();
    afterFinalizeDb();
    return c.json({
      ok: true,
      enqueue: {
        failed: true,
        error: q.error ?? 'POST /enqueue did not return 200/202',
      },
    });
  }

  await c.env.DB.prepare(
    'UPDATE recordings SET status = ?1, expected_parts = ?2, started_at = ?3, ended_at = ?4, updated_at = ?5 WHERE id = ?6'
  )
    .bind('processing', p.data.expectedParts, startAtSec, endAtSec, now, rid)
    .run();
  afterFinalizeDb();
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
    'SELECT id, status, r2_prefix, expected_parts, uploaded_parts, started_at, ended_at, capture_mode, created_at, merged_r2_key, merged_at, merge_error FROM recordings WHERE id = ?1 AND workspace_id = ?2'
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
      merged_r2_key: string | null;
      merged_at: number | null;
      merge_error: string | null;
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
    mergedR2Key: r.merged_r2_key,
    mergedAt: r.merged_at,
    mergeError: r.merge_error,
  });
});

export { app as recordingsRoutes };
