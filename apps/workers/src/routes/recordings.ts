import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { recordingTranscriptionRequestedSchema, recordingPartTranscriptionQueuedSchema, MAX_RECORDING_PARTICIPANT_EMAILS, browserSpeechPutBodySchema, serializeBrowserSpeechForDatabase, BROWSER_SPEECH_D1_INLINE_MAX_BYTES, browserSpeechR2ObjectKey, MAX_BROWSER_SPEECH_R2_BODY_BYTES } from '@paper/shared';
import { requireExtensionAuth, type ExtAuthVariables } from '../middleware/extension-auth';
import { lpushDomainEvent } from '../lib/enqueue-via-http';
import { scheduleMergeInWaitUntil } from '../lib/recording-merge';
import { hasWritableR2Storage, putR2Object } from '../lib/r2-put';
import { readBodyWithLimit } from '../lib/read-body-limited';
import { transcribeWebmChunkWithOpenRouter } from '../lib/openrouter-tab-stt-chunk';
import { isOpenRouterKeyRejectedError, openRouterKeyBlockForNewContent, resolveOpenRouterKey } from '../lib/workspace-ai-key';
import { billingBlockForNewContent } from '../lib/workspace-billing';
import { matchRecordingToCalendarEvent } from '../lib/google-calendar';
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
/** Marked moments kept per recording. */
const MAX_RECORDING_MOMENTS = 500;

const finalizeBodySchema = z.object({
  expectedParts: z.number().int().min(0).max(100_000),
  /**
   * Client (offscreen MediaRecorder) wall times — closer to real capture than API start vs finalize server time.
   * When both set and valid, overwrites D1 `started_at` / `ended_at` and STT `recordingWallClockSec`.
   */
  captureStartedAtSec: z.number().int().min(0).optional(),
  captureEndedAtSec: z.number().int().min(0).optional(),
  /**
   * Set by the extension when some parts could not be uploaded after all retries. The Worker then
   * finalizes with whatever reached R2 (a transcript with a gap beats no transcript at all).
   */
  allowPartial: z.boolean().optional(),
  /**
   * Sent by the recorder page as it unloads (browser quit, extension reload or update): finalize
   * now with the parts that already arrived, so transcription starts right away. Parts still queued
   * in the extension arrive when it runs again; each re-runs the merge.
   */
  interrupted: z.boolean().optional(),
  /** Moments marked while recording (extension 1.2.0+). Stored once per id, so resending is safe. */
  moments: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
        offsetMs: z.number().int().min(0).max(MAX_CAPTURE_SEC * 1000),
        label: z.string().max(200).optional(),
      })
    )
    .max(MAX_RECORDING_MOMENTS)
    .optional(),
});

type FinalizeMoment = NonNullable<z.infer<typeof finalizeBodySchema>['moments']>[number];

/** Store marked moments; ignores ids already stored and anything past the per-recording cap. */
async function saveRecordingMoments(
  db: NonNullable<PaperBindings['DB']>,
  recordingId: string,
  moments: FinalizeMoment[] | undefined,
  now: number
): Promise<void> {
  if (!moments || moments.length === 0) return;
  const stored = await db
    .prepare('SELECT id FROM recording_moments WHERE recording_id = ?1')
    .bind(recordingId)
    .all<{ id: string }>();
  const have = new Set((stored.results ?? []).map((r) => r.id));
  const room = MAX_RECORDING_MOMENTS - have.size;
  if (room <= 0) return;
  // A resend repeats the moments already stored: take the room left from the new ones.
  const seen = new Set<string>();
  const fresh = moments.filter((m) => !have.has(m.id) && !seen.has(m.id) && seen.add(m.id));
  if (fresh.length === 0) return;
  const stmt = db.prepare(
    'INSERT INTO recording_moments (recording_id, id, offset_ms, label, created_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (recording_id, id) DO NOTHING'
  );
  const rows = fresh.slice(0, room).map((m) => {
    const label = m.label?.trim() ? m.label.trim().slice(0, 200) : null;
    return stmt.bind(recordingId, m.id, m.offsetMs, label, now);
  });
  await db.batch(rows);
}

const app = new Hono<{ Bindings: PaperBindings; Variables: ExtAuthVariables }>();

/** Largest single part upload accepted (bytes). */
const MAX_PART_BYTES = 50 * 1024 * 1024;
/** One live tab-audio chunk (~4 s WebM) sent for STT while capturing. */
const MAX_LIVE_TAB_STT_BYTES = 6 * 1024 * 1024;

/**
 * Upper bound on part indexes for a recording created at `createdAtSec`. The extension cuts a part
 * every 20 s; allow 4x that rate plus slack (track restarts make short parts). This stops a client
 * from uploading tiny parts at arbitrary indexes, each of which would queue STT and a full re-merge.
 */
function maxPartIndex(createdAtSec: number | null, nowSec: number): number {
  if (createdAtSec == null) return 100_000;
  return Math.min(100_000, Math.floor(Math.max(0, nowSec - createdAtSec) / 5) + 60);
}

/**
 * The recording was finished without its recorder's Stop (the reconciler saw it go quiet, or its
 * unload beacon) but the recorder is back: a heartbeat or a part arrived. Reopen it, so the rest of
 * the meeting uploads normally and its own finalize merges once, instead of a full re-merge per
 * part. A merge still running for the early finish is ignored when it reports (complete-stt
 * phase 1 never publishes over `uploading`). Only 1.2.0+ recorders (with a heartbeat) qualify.
 */
async function reopenAutoFinalizedRecording(db: NonNullable<PaperBindings['DB']>, recordingId: string, now: number): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE recordings SET status = 'uploading', auto_finalized_at = NULL, ended_at = NULL, processing_since = NULL,
         stt_attempts = 0, merge_error = NULL, client_seen_at = ?2, updated_at = ?2
       WHERE id = ?1 AND auto_finalized_at IS NOT NULL AND client_seen_at IS NOT NULL
         AND status IN ('processing', 'ready', 'failed')`
    )
    .bind(recordingId, now)
    .run();
  const reopened = (r.meta?.changes ?? 0) > 0;
  if (reopened) console.log('[recordings] recorder came back; reopened', recordingId);
  return reopened;
}

async function requeueMergeAfterLatePart(
  env: PaperBindings,
  workspaceId: string,
  recordingId: string,
  r2Prefix: string,
  reason = 'late'
): Promise<void> {
  const rec = await env.DB.prepare('SELECT uploaded_parts, started_at, ended_at FROM recordings WHERE id = ?1')
    .bind(recordingId)
    .first<{ uploaded_parts: number; started_at: number | null; ended_at: number | null }>();
  if (!rec) return;
  const wall =
    rec.started_at != null && rec.ended_at != null && rec.ended_at > rec.started_at ? rec.ended_at - rec.started_at : undefined;
  const ev = recordingTranscriptionRequestedSchema.safeParse({
    type: 'recording.transcription.requested',
    workspaceId,
    recordingId,
    r2Prefix,
    idempotencyKey: `rec-tx-${recordingId}-${reason}-${rec.uploaded_parts}-${rec.ended_at ?? 0}`,
    occurredAt: new Date().toISOString(),
    expectedParts: rec.uploaded_parts,
    ...(wall != null ? { recordingWallClockSec: wall } : {}),
  });
  if (!ev.success) return;
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `UPDATE recordings SET
       processing_since = CASE WHEN status = 'processing' THEN COALESCE(processing_since, ?2) ELSE ?2 END,
       stt_attempts = CASE WHEN status = 'processing' THEN stt_attempts ELSE 0 END,
       status = 'processing', expected_parts = MAX(COALESCE(expected_parts, 0), ?1), updated_at = ?2
     WHERE id = ?3`
  )
    .bind(rec.uploaded_parts, now, recordingId)
    .run();
  const q = await lpushDomainEvent(env, ev.data);
  if (!q.ok) {
    console.warn('[recordings] late-part merge enqueue failed (reconciler will retry)', recordingId, q.error);
  }
}

function validCaptureRange(a: number | undefined, b: number | undefined, now: number): a is number {
  return (
    typeof a === 'number' &&
    typeof b === 'number' &&
    b >= a &&
    b - a <= MAX_CAPTURE_SEC &&
    a <= now + 120 &&
    b <= now + 300
  );
}

/**
 * Finalize for a recording that was already finalized without the extension: by the reconciler
 * after the recorder went quiet, or by an interrupted finalize as the browser quit. The real
 * capture end and the late parts arrive now: widen the stored range and re-run the merge, so the
 * late parts keep their times instead of being clamped to the guessed end.
 */
async function extendFinalizedRecording(
  env: PaperBindings,
  workspaceId: string,
  rec: { id: string; r2_prefix: string; uploaded_parts: number; expected_parts: number | null; ended_at: number | null },
  body: { captureStartedAtSec?: number; captureEndedAtSec?: number },
  now: number
): Promise<void> {
  if (!env.DB) return;
  const a = body.captureStartedAtSec;
  const b = body.captureEndedAtSec;
  const clientOk = validCaptureRange(a, b, now);
  const endedAt = rec.ended_at ?? 0;
  const extendsEnd = clientOk && (b as number) > endedAt + 1;
  const moreParts = rec.uploaded_parts > (rec.expected_parts ?? 0);
  if (!extendsEnd && !moreParts) return;
  await env.DB.prepare(
    `UPDATE recordings SET
       ended_at = MAX(COALESCE(ended_at, 0), ?1),
       started_at = COALESCE(started_at, ?2),
       expected_parts = MAX(COALESCE(expected_parts, 0), uploaded_parts),
       updated_at = ?3
     WHERE id = ?4`
  )
    .bind(extendsEnd ? (b as number) : endedAt, clientOk ? a : null, now, rec.id)
    .run();
  await requeueMergeAfterLatePart(env, workspaceId, rec.id, rec.r2_prefix, 'refinalize');
}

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
  // Paper Cloud: only with PAPER_BILLING_REQUIRED on. Parts of recordings already started still upload.
  const billingBlock = await billingBlockForNewContent(c.env, workspaceId, 'recording');
  if (billingBlock) {
    return c.json(billingBlock, 402);
  }
  // Paper Cloud: transcription and summaries run on the workspace's own key, so ask for it up front.
  const keyBlock = await openRouterKeyBlockForNewContent(c.env, workspaceId, 'recording');
  if (keyBlock) {
    return c.json(keyBlock, 409);
  }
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
  // Google Calendar: name the recording after the meeting the user is in and keep its attendee list
  // (display only, never invited). In the background so it never delays or fails the start.
  getExecutionContext(c)?.waitUntil(
    matchRecordingToCalendarEvent(c.env, { recordingId: id, userId: ext.sub, sourceUrl: b.sourceUrl ?? null, nowSec: now })
      .then((outcome) => {
        if (outcome !== 'unavailable' && outcome !== 'not_connected') {
          console.log('[recordings] calendar match', id, outcome);
        }
      })
      .catch((e) => {
        console.warn('[recordings] calendar match failed', id, e instanceof Error ? e.message : e);
      })
  );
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
  if (part > 100_000) {
    return c.json({ error: 'Invalid part' }, 400);
  }
  const row = await c.env.DB.prepare(
    'SELECT id, user_id, r2_prefix, workspace_id, status, created_at FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(rid, workspaceId)
    .first<{
      id: string;
      user_id: string;
      r2_prefix: string | null;
      workspace_id: string;
      status: string;
      created_at: number | null;
    }>();
  if (!row || row.user_id !== ext.sub) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (part > maxPartIndex(row.created_at, Math.floor(Date.now() / 1000))) {
    return c.json({ error: 'Invalid part' }, 400);
  }
  const declaredLen = Number(c.req.header('content-length') ?? '');
  if (Number.isFinite(declaredLen) && declaredLen > MAX_PART_BYTES) {
    // Reject before buffering the body (the isolate has ~128 MB).
    return c.json({ error: 'Part too large' }, 413);
  }
  if (row.status === 'aborted') {
    // 410 tells the extension's upload queue to drop this recording instead of retrying forever.
    return c.json({ error: 'Recording was aborted' }, 410);
  }
  if (!row.r2_prefix) {
    return c.json({ error: 'Missing r2 prefix' }, 500);
  }
  const key = `${row.r2_prefix}/part-${String(part).padStart(5, '0')}.webm`;
  const body = c.req.raw.body;
  if (body == null) {
    return c.json({ error: 'Empty body' }, 400);
  }
  // Counted while streaming: a chunked upload without Content-Length can't exhaust isolate memory.
  const read = await readBodyWithLimit(body, MAX_PART_BYTES);
  if (!read.ok) {
    return c.json({ error: 'Part too large' }, 413);
  }
  const buf = read.buf;
  const size = buf.byteLength;
  if (size < 1) {
    return c.json({ error: 'Empty body' }, 400);
  }
  const checksum = c.req.header('x-paper-part-sha256') ?? c.req.header('X-Paper-Part-Sha256') ?? null;
  const contentType = c.req.header('content-type') ?? 'application/octet-stream';
  const existed = await c.env.DB.prepare(
    'SELECT 1 AS x FROM recording_parts WHERE recording_id = ?1 AND part_index = ?2'
  )
    .bind(rid, part)
    .first<{ x: number }>();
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
     updated_at = ?2,
     client_seen_at = CASE WHEN client_seen_at IS NULL THEN NULL ELSE ?2 END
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
  // Once per part: a retried PUT (response lost) must not transcribe the same audio again.
  if (partEv.success && !existed) {
    const q = await lpushDomainEvent(c.env, partEv.data);
    if (!q.ok && q.configured) {
      // Not fatal: the merge step transcribes any part that has no STT row yet.
      console.warn('[recordings] part STT enqueue failed', rid, part, q.error);
    }
  }
  if (row.status === 'processing' || row.status === 'ready' || row.status === 'failed') {
    if (await reopenAutoFinalizedRecording(c.env.DB, rid, now)) {
      // The recorder is back: its own finalize merges everything once.
    } else if (!existed) {
      // Late part (extension flushed its offline queue after finalize): re-run the merge so the
      // transcript includes it. The merge is idempotent (segments are replaced).
      await requeueMergeAfterLatePart(c.env, workspaceId, rid, row.r2_prefix);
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
  const declaredLen = Number(c.req.header('content-length') ?? '');
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BROWSER_SPEECH_R2_BODY_BYTES) {
    return c.json({ error: 'browser-speech body too large' }, 413);
  }
  const read = await readBodyWithLimit(c.req.raw.body, MAX_BROWSER_SPEECH_R2_BODY_BYTES);
  if (!read.ok) {
    return c.json({ error: 'browser-speech body too large' }, 413);
  }
  const bodyBuf = read.buf;
  if (bodyBuf.byteLength < 1) {
    return c.json({ error: 'Empty body' }, 400);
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
  const declaredLen = Number(c.req.header('content-length') ?? '');
  if (Number.isFinite(declaredLen) && declaredLen > MAX_LIVE_TAB_STT_BYTES) {
    return c.json({ error: 'Chunk too large' }, 413);
  }
  const read = await readBodyWithLimit(body, MAX_LIVE_TAB_STT_BYTES);
  if (!read.ok) {
    return c.json({ error: 'Chunk too large' }, 413);
  }
  const buf = read.buf;
  if (buf.byteLength < 1) {
    return c.json({ error: 'Empty audio' }, 400);
  }
  // The recording's workspace pays (its own OpenRouter key when it has one).
  const key = await resolveOpenRouterKey(c.env, workspaceId);
  if (!key.ok) {
    return c.json(
      { error: key.code === 'platform_key_missing' ? 'Live tab STT requires OPENROUTER_API_KEY' : key.message },
      503
    );
  }
  try {
    const textRaw = await transcribeWebmChunkWithOpenRouter(c.env, key.credential, buf);
    const text = textRaw.trim();
    if (!text || /^\(?no speech detected\)?\.?$/i.test(text)) {
      return c.json({ ok: true, text: '', partIndex });
    }
    return c.json({ ok: true, text, partIndex });
  } catch (e) {
    if (isOpenRouterKeyRejectedError(e)) {
      return c.json({ error: e.message, code: e.code }, 402);
    }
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
    'SELECT id, user_id, r2_prefix, uploaded_parts, expected_parts, status, started_at, ended_at, created_at FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(rid, workspaceId)
    .first<{
      id: string;
      user_id: string;
      r2_prefix: string | null;
      uploaded_parts: number;
      expected_parts: number | null;
      status: string;
      started_at: number | null;
      ended_at: number | null;
      created_at: number | null;
    }>();
  if (!rec || rec.user_id !== ext.sub) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (rec.status === 'aborted') {
    return c.json({ error: 'Recording was aborted' }, 410);
  }
  /**
   * Idempotent: the extension retries finalize after network errors, and the reconciler may have
   * auto-finalized a recording whose extension went away. Parts that arrive after finalize
   * re-trigger the merge from the part upload route. A `failed` recording is re-driven.
   */
  const nowSec = Math.floor(Date.now() / 1000);
  await saveRecordingMoments(c.env.DB, rid, p.data.moments, nowSec);
  if (rec.status === 'processing' || rec.status === 'ready') {
    if (!p.data.interrupted && rec.r2_prefix) {
      // The recorder's own finalize: it is done, so a late heartbeat must not reopen the row.
      await c.env.DB.prepare('UPDATE recordings SET auto_finalized_at = NULL WHERE id = ?1').bind(rid).run();
      await extendFinalizedRecording(c.env, workspaceId, { ...rec, r2_prefix: rec.r2_prefix }, p.data, nowSec);
    }
    return c.json({ ok: true, alreadyFinalized: true });
  }
  if (p.data.interrupted && rec.uploaded_parts < 1) {
    // Nothing arrived yet: the parts are still queued in the extension and come when it runs again
    // (or the reconciler settles the row once the recorder stays quiet).
    return c.json({ ok: true, deferred: true });
  }
  if (rec.uploaded_parts < p.data.expectedParts && !p.data.allowPartial && !p.data.interrupted) {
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
  if (rec.uploaded_parts < p.data.expectedParts) {
    console.warn('[recordings/finalize] partial upload', { recordingId: rid, uploaded: rec.uploaded_parts, expected: p.data.expectedParts });
  }
  const now = Math.floor(Date.now() / 1000);
  /**
   * Never trust a client count beyond what could exist: with `allowPartial` the client may claim
   * parts that never arrived, and `expected_parts` drives R2 fallback reads in jobs.
   */
  const claimed = p.data.interrupted
    ? rec.uploaded_parts
    : p.data.allowPartial
      ? Math.min(p.data.expectedParts, rec.uploaded_parts + 50)
      : p.data.expectedParts;
  const expectedParts = Math.max(
    rec.uploaded_parts,
    Math.min(claimed, maxPartIndex(rec.created_at, now) + 1)
  );
  const a = p.data.captureStartedAtSec;
  const b = p.data.captureEndedAtSec;
  /**
   * `b > a` would reject sub‑second / same-second captures after client uses second precision.
   * `b` may be at or slightly after server `now` if the device clock is ahead; cap extreme skew.
   */
  const clientOk = validCaptureRange(a, b, now) && typeof b === 'number';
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
    // Unique per finalize: a recording reopened after an early finish is finalized again, and jobs
    // drop a repeated key for a few minutes. A retry of the same finalize still collapses.
    idempotencyKey: `rec-tx-${rid}-${expectedParts}-${endAtSec}`,
    occurredAt: new Date().toISOString(),
    expectedParts,
    ...(wallClockSec != null ? { recordingWallClockSec: wallClockSec } : {}),
  });
  if (!ev.success) {
    return c.json({ error: 'event' }, 500);
  }
  const q = await lpushDomainEvent(c.env, ev.data);

  const afterFinalizeDb = () => {
    if (hasWritableR2Storage(c.env) && expectedParts > 0) {
      scheduleMergeInWaitUntil(getExecutionContext(c), c.env, c.env.DB, {
        recordingId: rid,
        r2Prefix: rec.r2_prefix!,
        expectedParts,
      });
    }
  };

  /** Unload beacon: the recorder may come back with more (see `reopenAutoFinalizedRecording`). */
  const autoFinalizedAt = p.data.interrupted ? now : null;

  // No enqueue bridge (`PAPER_ENQUEUE_BASE_URL`): parts are already in R2 — still complete the row as successful (no 503 / no `failed`).
  if (!q.configured) {
    await c.env.DB.prepare(
      'UPDATE recordings SET status = ?1, expected_parts = ?2, started_at = ?3, ended_at = ?4, updated_at = ?5, auto_finalized_at = ?7 WHERE id = ?6'
    )
      .bind('ready', expectedParts, startAtSec, endAtSec, now, rid, autoFinalizedAt)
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
    // think finalize failed. Keep the row in `processing` (NOT `ready` — that would show an empty
    // transcript forever); the scheduled reconciler re-drives STT once jobs is reachable again.
    console.error('[recordings/finalize] enqueue failed', { recordingId: rid, error: q.error });
    await c.env.DB.prepare(
      'UPDATE recordings SET status = ?1, expected_parts = ?2, started_at = ?3, ended_at = ?4, updated_at = ?5, processing_since = ?5, stt_attempts = 0, merge_error = ?7, auto_finalized_at = ?8 WHERE id = ?6'
    )
      .bind('processing', expectedParts, startAtSec, endAtSec, now, rid, 'Transcription queue unreachable; will retry.', autoFinalizedAt)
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
    'UPDATE recordings SET status = ?1, expected_parts = ?2, started_at = ?3, ended_at = ?4, updated_at = ?5, processing_since = ?5, stt_attempts = 0, merge_error = NULL, auto_finalized_at = ?7 WHERE id = ?6'
  )
    .bind('processing', expectedParts, startAtSec, endAtSec, now, rid, autoFinalizedAt)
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

/**
 * Recorder liveness (extension 1.2.0+): every 30 s while a recording is live, paused included.
 * Lets the reconciler finalize a recording within minutes once its browser is gone.
 */
app.post('/workspaces/:ws/recordings/:rid/heartbeat', requireExtensionAuth, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const ext = c.get('ext');
  const workspaceId = c.req.param('ws');
  const rid = c.req.param('rid');
  const row = await c.env.DB.prepare('SELECT user_id, status FROM recordings WHERE id = ?1 AND workspace_id = ?2')
    .bind(rid, workspaceId)
    .first<{ user_id: string; status: string }>();
  if (!row || row.user_id !== ext.sub) {
    return c.json({ error: 'Not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  if (row.status === 'uploading') {
    await c.env.DB.prepare("UPDATE recordings SET client_seen_at = ?1 WHERE id = ?2 AND status = 'uploading'")
      .bind(now, rid)
      .run();
  } else if (
    (row.status === 'processing' || row.status === 'ready' || row.status === 'failed') &&
    (await reopenAutoFinalizedRecording(c.env.DB, rid, now))
  ) {
    // Finished early while the recorder was offline or asleep; it is still recording.
    return c.json({ ok: true, status: 'uploading', reopened: true });
  }
  return c.json({ ok: true, status: row.status });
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
