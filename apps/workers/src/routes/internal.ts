import { Hono } from 'hono';
import { z } from 'zod';
import type { D1PreparedStatement } from '@cloudflare/workers-types';
import type { Context } from 'hono';
import {
  parseDomainEvent,
  recordingEmbeddingsPurgeSchema,
  recordingTranscriptionRequestedSchema,
  isAllowedDashboardChatModelId,
  openRouterKeyFailureCodeSchema,
  openRouterKeyFailureMessage,
  normalizeIanaTimeZone,
} from '@paper/shared';
import { requireInternal } from '../middleware/internal-auth';
import { ensureD1UserForWeb } from '../lib/ensure-d1-user';
import { ensureDefaultGeneralChannel } from '../lib/workspace-default-channel';
import { sendAuthEmail } from '../lib/auth-email';
import {
  channelPageUrl,
  sendChannelInviteEmail,
  sendWorkspaceInviteEmail,
  workspaceInviteAcceptUrl,
} from '../lib/workspace-email';
import { sendRecordingSummaryReadyEmail } from '../lib/recording-ready-email';
import { notifyRecordingParticipants } from '../lib/recording-participant-notify';
import {
  syncParticipantInviteSharesForUser,
  syncParticipantSharesForWorkspaceMember,
} from '../lib/sync-participant-shares';
import { lpushDomainEvent } from '../lib/enqueue-via-http';
import { getR2Object, hasWritableR2Storage, listR2Objects, putR2Object } from '../lib/r2-put';
import {
  enqueueR2PrefixDeleteStmt,
  processPendingR2Deletes,
  r2CleanupPrefixesForRecording,
} from '../lib/r2-delete-outbox';
import { chainLazyReadableByteStreams } from '../lib/r2-stream-chain';
import { isStreamSentinelKey } from '../lib/recording-merge';
import {
  isWorkspaceMember,
  viewerCanAccessWorkspaceRecording,
  viewerOwnsWorkspaceRecording,
} from '../lib/recording-access';
import { isKnownMeetingLanguageId, meetingLanguageLabel } from '../lib/meeting-language-labels';
import { translateRecordingLocale, type CanonicalSegment } from '../lib/openrouter-translate-recording';
import {
  isOpenRouterKeyRejectedError,
  openRouterKeyFailureStatus,
  resolveOpenRouterKey,
  openRouterKeyBlockForNewContent,
} from '../lib/workspace-ai-key';
import type { PaperBindings } from '../types';
import { agentInternalRoutes } from './agent-internal';
import { workspaceAiKeyRoutes } from './workspace-ai-key';
import { weeklyDigestInternalRoutes } from './weekly-digest-internal';
import { billingInternalRoutes } from './billing-internal';
import { googleCalendarInternalRoutes } from './google-calendar-internal';
import { billingBlockForNewContent } from '../lib/workspace-billing';
import { readRecordingCalendarEvent } from '../lib/google-calendar';

const app = new Hono<{ Bindings: PaperBindings }>();

app.route('/agent', agentInternalRoutes);
app.route('/workspace/ai-key', workspaceAiKeyRoutes);
app.route('/weekly-digest', weeklyDigestInternalRoutes);
app.route('/billing', billingInternalRoutes);
app.route('/google-calendar', googleCalendarInternalRoutes);

/** `waitUntil` when the runtime provides it (Hono's getter throws in tests); otherwise fire-and-forget. */
function runInBackground(c: Context<{ Bindings: PaperBindings }>, p: Promise<unknown>): void {
  let ec: { waitUntil?: (p: Promise<unknown>) => void } | undefined;
  try {
    ec = c.executionCtx;
  } catch {
    ec = undefined;
  }
  if (typeof ec?.waitUntil === 'function') {
    ec.waitUntil(p);
  } else {
    void p;
  }
}

function recordingWallDurationSec(
  startedAt: number | null,
  endedAt: number | null
): number | null {
  if (startedAt == null || endedAt == null || endedAt < startedAt) {
    return null;
  }
  return endedAt - startedAt;
}

type DbSegmentRow = {
  id: string;
  sequence: number;
  start_ms: number;
  end_ms: number;
  text: string;
  speaker_label: string | null;
  stt_model: string | null;
  created_at: number;
};

const SEGMENT_PAGE_SIZE = 1_000;
/** Safety cap (~2 days of speech at a few seconds per segment); far above any real meeting. */
const MAX_SEGMENTS_LOADED = 50_000;

/** All transcript segments of a recording in sequence order, read in keyset pages. */
async function loadAllRecordingSegments(
  db: NonNullable<PaperBindings['DB']>,
  recordingId: string
): Promise<DbSegmentRow[]> {
  const out: DbSegmentRow[] = [];
  let after = -1;
  while (out.length < MAX_SEGMENTS_LOADED) {
    const page = await db
      .prepare(
        `SELECT id, sequence, start_ms, end_ms, text, speaker_label, stt_model, created_at
         FROM recording_transcript_segments
         WHERE recording_id = ?1 AND sequence > ?2
         ORDER BY sequence ASC
         LIMIT ?3`
      )
      .bind(recordingId, after, SEGMENT_PAGE_SIZE)
      .all<DbSegmentRow>();
    const rows = page.results ?? [];
    out.push(...rows);
    if (rows.length < SEGMENT_PAGE_SIZE) break;
    after = rows[rows.length - 1]!.sequence;
  }
  return out;
}

function segmentRowToCanonical(s: DbSegmentRow): CanonicalSegment {
  return {
    id: s.id,
    sequence: s.sequence,
    startMs: s.start_ms,
    endMs: s.end_ms,
    text: s.text,
    speakerLabel: s.speaker_label,
    sttModel: s.stt_model,
    createdAt: s.created_at,
  };
}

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
  await syncParticipantInviteSharesForUser(c.env.DB, {
    memberUserId: out.d1UserId,
    memberEmailLower: b.email.trim().toLowerCase(),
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
 * LPUSH a domain event via the jobs `POST /enqueue` sidecar (see `PAPER_ENQUEUE_BASE_URL` + `REDIS_URL`).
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
        error: 'Enqueue bridge not configured',
        hint: 'Set PAPER_ENQUEUE_BASE_URL (e.g. http://127.0.0.1:8790) and run apps/jobs with PAPER_ENQUEUE_HTTP_PORT=8790 and REDIS_URL',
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
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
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
  const ct = c.req.header('content-type') ?? undefined;
  await putR2Object(c.env, key, body, { contentType: ct });
  return c.json({ ok: true, key });
});

const completeSttBody = z.object({
  recordingId: z.string().min(1),
  at: z.number().int().optional(),
  /**
   * AI title from the transcript (jobs). Only fills a title that is still empty: a title the user typed
   * and one taken from their Google Calendar event (set at start) are never replaced.
   */
  suggestedTitle: z.string().max(512).optional(),
  /** Raw markdown: full transcript from STT (jobs). */
  transcriptMarkdown: z.string().max(2_000_000).optional(),
  /** Raw markdown: Fireflies-style AI meeting notes (jobs). */
  aiSummaryMarkdown: z.string().max(2_000_000).optional(),
  /**
   * The AI summary could not be produced because of the workspace's own OpenRouter key. Stored as
   * a fixed user-visible message in `merge_error` (the recording itself is still `ready`).
   */
  aiSummaryError: openRouterKeyFailureCodeSchema.optional(),
});

/**
 * Jobs: mark recording as ready after STT has written segments (phase 1, with `transcriptMarkdown`),
 * then add the title and AI summary (phase 2, without it). A phase 2 that arrives after a newer run
 * took over is ignored and answers `{ ok: true, superseded: true }`.
 */
app.post('/recording/complete-stt', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = completeSttBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const at = p.data.at ?? Math.floor(Date.now() / 1000);
  const t = p.data.suggestedTitle?.trim();
  const summaryError = p.data.aiSummaryError ? openRouterKeyFailureMessage(p.data.aiSummaryError) : null;
  if (p.data.transcriptMarkdown !== undefined) {
    // Phase 1: the merge publishes the transcript and the recording becomes `ready`.
    const cur = await c.env.DB.prepare('SELECT ai_summary_markdown FROM recordings WHERE id = ?1')
      .bind(p.data.recordingId)
      .first<{ ai_summary_markdown: string | null }>();
    const nextAi =
      p.data.aiSummaryMarkdown !== undefined ? p.data.aiSummaryMarkdown : cur?.ai_summary_markdown ?? null;
    // Never over `uploading`: the recording was reopened (its recorder came back after an early
    // finish), so this merge is out of date and the recorder's own finalize runs a new one.
    const r = await c.env.DB.prepare(
      `UPDATE recordings SET status = ?1, updated_at = ?2, transcript_markdown = ?3, ai_summary_markdown = ?4, merge_error = ?6
       WHERE id = ?5 AND status <> 'uploading'`
    )
      .bind('ready', at, p.data.transcriptMarkdown, nextAi, p.data.recordingId, summaryError)
      .run();
    if ((r.meta?.changes ?? 0) === 0) {
      return c.json({ ok: true, superseded: true });
    }
  } else {
    /**
     * Phase 2 (no transcript in the body): title and AI summary for the transcript phase 1 published.
     * Applies only while the row is still `ready`. Anything else means a newer run took over (e.g.
     * Regenerate cleared the transcript and set `processing`), and this late summary must not
     * bring back `ready` over it.
     */
    const r = await c.env.DB.prepare(
      `UPDATE recordings SET updated_at = ?1, ai_summary_markdown = COALESCE(?2, ai_summary_markdown), merge_error = ?3
       WHERE id = ?4 AND status = 'ready'`
    )
      .bind(at, p.data.aiSummaryMarkdown ?? null, summaryError, p.data.recordingId)
      .run();
    if ((r.meta?.changes ?? 0) === 0) {
      return c.json({ ok: true, superseded: true });
    }
  }
  if (t && t.length > 0) {
    await c.env.DB.prepare(
      `UPDATE recordings SET title = ?1, updated_at = ?2
       WHERE id = ?3 AND status = 'ready' AND (title IS NULL OR TRIM(COALESCE(title, '')) = '')`
    )
      .bind(t.slice(0, 512), at, p.data.recordingId)
      .run();
  }
  return c.json({ ok: true });
});

const recordingMarkFailedBody = z.object({
  recordingId: z.string().min(1).max(128),
  error: z.string().max(2_000).optional(),
  /** Set when the workspace's own OpenRouter key caused the failure (shown instead of the generic text). */
  reason: openRouterKeyFailureCodeSchema.optional(),
});

/**
 * Jobs: STT exhausted its retries (dead-lettered). Mark the recording `failed` so the web page
 * stops showing "processing" forever and offers Regenerate. Never downgrades a `ready` row.
 */
app.post('/recording/mark-failed', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingMarkFailedBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const now = Math.floor(Date.now() / 1000);
  const r = await c.env.DB.prepare(
    "UPDATE recordings SET status = 'failed', merge_error = ?1, updated_at = ?2 WHERE id = ?3 AND status IN ('processing', 'uploading')"
  )
    // `merge_error` is shown to users: store a fixed message and keep the technical detail in logs.
    .bind(
      p.data.reason
        ? openRouterKeyFailureMessage(p.data.reason)
        : 'Transcription failed after several attempts. Use Regenerate to try again.',
      now,
      p.data.recordingId
    )
    .run();
  if (p.data.error) console.warn('[internal/mark-failed]', p.data.recordingId, p.data.error.slice(0, 1_000));
  return c.json({ ok: true, updated: (r.meta?.changes ?? 0) > 0 });
});

/** Jobs: raw Web Speech from D1 and/or R2 (large captures). */
app.get('/recording/:recordingId/browser-speech', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const recordingId = c.req.param('recordingId');
  const row = await c.env.DB.prepare(
    'SELECT browser_speech_raw, browser_speech_r2_key FROM recordings WHERE id = ?1'
  )
    .bind(recordingId)
    .first<{ browser_speech_raw: string | null; browser_speech_r2_key: string | null }>();
  if (!row) {
    return c.json({ error: 'Not found' }, 404);
  }
  return c.json({ raw: row.browser_speech_raw, r2Key: row.browser_speech_r2_key });
});

const recordingPartSttBody = z.object({
  partIndex: z.number().int().min(0),
  text: z.string(),
});

/** Jobs: UPSERT one incremental part STT row (OpenRouter on single WebM chunk). */
app.post('/recording/:recordingId/part-stt', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const recordingId = c.req.param('recordingId');
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingPartSttBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const rec = await c.env.DB.prepare('SELECT id FROM recordings WHERE id = ?1')
    .bind(recordingId)
    .first<{ id: string }>();
  if (!rec) {
    return c.json({ error: 'Not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO recording_part_stt (recording_id, part_index, text, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(recording_id, part_index) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`
    ).bind(recordingId, p.data.partIndex, p.data.text, now),
    // Merge progress heartbeat: the reconciler re-drives `processing` rows by `updated_at`.
    c.env.DB.prepare(
      "UPDATE recordings SET updated_at = MAX(updated_at, ?1) WHERE id = ?2 AND status = 'processing'"
    ).bind(now, recordingId),
  ]);
  return c.json({ ok: true });
});

/**
 * Jobs: list incremental part STT rows for merge (ordered by part_index). `?partIndex=N` returns
 * only that part's row (the part job checks whether it was already transcribed).
 */
app.get('/recording/:recordingId/part-stt', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const recordingId = c.req.param('recordingId');
  const partIndexRaw = c.req.query('partIndex');
  let partIndex: number | null = null;
  if (partIndexRaw !== undefined) {
    partIndex = Number(partIndexRaw);
    if (!Number.isInteger(partIndex) || partIndex < 0) {
      return c.json({ error: 'Invalid partIndex' }, 400);
    }
  }
  const q = await (partIndex === null
    ? c.env.DB.prepare(
        'SELECT part_index, text FROM recording_part_stt WHERE recording_id = ?1 ORDER BY part_index ASC'
      ).bind(recordingId)
    : c.env.DB.prepare(
        'SELECT part_index, text FROM recording_part_stt WHERE recording_id = ?1 AND part_index = ?2'
      ).bind(recordingId, partIndex)
  ).all<{ part_index: number; text: string }>();
  const rows = q.results ?? [];
  return c.json({
    parts: rows.map((r) => ({ partIndex: r.part_index, text: r.text })),
  });
});

const recordingReadyEmailBody = z.object({
  recordingId: z.string().min(1).max(128),
});

/**
 * Jobs: email the host once that transcript + AI summary are ready (idempotent in DB). Does nothing
 * (`skipped: true, reason: 'not_ready'`) unless the recording is `ready` with a transcript.
 */
app.post('/recording/ready-email', requireInternal, async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingReadyEmailBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const r = await sendRecordingSummaryReadyEmail(c.env, { recordingId: p.data.recordingId });
  if (!r.ok) {
    if (r.error === 'Not found') {
      return c.json({ error: r.error }, 404);
    }
    return c.json({ error: r.error }, 502);
  }
  return c.json(r);
});

const recordingParticipantNotifyBody = z.object({
  recordingId: z.string().min(1).max(128),
});

/**
 * Jobs: email participant invitees + grant workspace shares once the meeting is ready. Does nothing
 * (`skipped: true, reason: 'not_ready'`) unless the recording is `ready` with a transcript.
 */
app.post('/recording/participant-notify', requireInternal, async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingParticipantNotifyBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const r = await notifyRecordingParticipants(c.env, { recordingId: p.data.recordingId });
  if (!r.ok) {
    if (r.error === 'Not found') {
      return c.json({ error: r.error }, 404);
    }
    return c.json({ error: r.error }, 502);
  }
  if (r.skipped) {
    return c.json({ ok: true, skipped: true, reason: r.skipped });
  }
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
  scope: z.enum(['mine', 'shared']).optional().default('mine'),
  /** Pagination: unix seconds matching `ORDER BY COALESCE(r.started_at, r.created_at) DESC`. */
  cursorSortTs: z.number().int().optional(),
  /** Pagination: tie-break recording id from previous page last row. */
  cursorId: z.string().min(1).optional(),
  /** Server-side substring match on title / tab title / URL (case-insensitive). */
  search: z.string().max(200).optional(),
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
  const d1UserId = map.d1_user_id;
  const pageLimit = Math.min(Math.max(b.limit ?? 50, 1), 100);
  const fetchLimit = pageLimit + 1;
  const cursorTs = b.cursorSortTs;
  const cursorId = b.cursorId;
  if ((cursorTs === undefined) !== (cursorId === undefined)) {
    return c.json({ error: 'cursorSortTs and cursorId must both be set or both omitted' }, 400);
  }
  const hasCursor = cursorTs !== undefined && cursorId !== undefined;
  const searchNeedle = (b.search ?? '').trim();

  const sep = '\u001f';
  const speakerLabelsFromSubqueryCsv = (csv: string | null): string[] => {
    const raw = csv?.trim();
    if (!raw) return [];
    return raw
      .split(sep)
      .map((x) => x.trim())
      .filter((x) => x.length > 0);
  };

  if (b.scope === 'shared') {
    /** Recordings explicitly shared with this user (`recording_shares`), including participant-invite shares where they are not a member of the host workspace. */
    const sharedWhereFragments: string[] = [];
    const sharedBinds: unknown[] = [d1UserId];
    if (hasCursor) {
      sharedWhereFragments.push(
        `AND (
          COALESCE(r.started_at, r.created_at) < ?
          OR (COALESCE(r.started_at, r.created_at) = ? AND r.id < ?)
        )`
      );
      sharedBinds.push(cursorTs!, cursorTs!, cursorId!);
    }
    if (searchNeedle.length > 0) {
      sharedWhereFragments.push(
        `AND (
          instr(lower(coalesce(r.title,'')), lower(?)) > 0
          OR instr(lower(coalesce(r.source_tab_title,'')), lower(?)) > 0
          OR instr(lower(coalesce(r.source_url,'')), lower(?)) > 0
        )`
      );
      sharedBinds.push(searchNeedle, searchNeedle, searchNeedle);
    }
    sharedBinds.push(fetchLimit);

    /**
     * Workspace-total count for the meetings header label. Separate query so the page slice does
     * not lose its cursor and `transcriptSegmentCount` aggregates, but kept cursor-free so the
     * number reflects the entire scope (matched by search if present, ignoring pagination).
     */
    const sharedCountWhereFragments: string[] = [];
    const sharedCountBinds: unknown[] = [d1UserId];
    if (searchNeedle.length > 0) {
      sharedCountWhereFragments.push(
        `AND (
          instr(lower(coalesce(r.title,'')), lower(?)) > 0
          OR instr(lower(coalesce(r.source_tab_title,'')), lower(?)) > 0
          OR instr(lower(coalesce(r.source_url,'')), lower(?)) > 0
        )`
      );
      sharedCountBinds.push(searchNeedle, searchNeedle, searchNeedle);
    }

    const [sharedRows, sharedCountRow] = await Promise.all([
      c.env.DB.prepare(
        /**
         * Pick the page of ids first, then compute per-recording segment aggregates for just those
         * rows (index lookups) instead of joining + grouping every segment of every match.
         */
        `SELECT
       rec.id, rec.workspace_id, rec.title, rec.source_tab_title, rec.source_url, rec.status, rec.capture_mode,
       rec.expected_parts, rec.uploaded_parts, rec.started_at, rec.ended_at, rec.created_at,
       rec.merged_r2_key, rec.merged_at,
       u.name AS owner_name,
       u.email AS owner_email,
       (SELECT COUNT(*) FROM recording_transcript_segments s WHERE s.recording_id = rec.id) as transcript_segment_count,
       (SELECT MAX(s.end_ms) FROM recording_transcript_segments s WHERE s.recording_id = rec.id) as transcript_end_ms,
       (SELECT group_concat(lbl, char(31)) FROM (
         SELECT DISTINCT trim(speaker_label) AS lbl
         FROM recording_transcript_segments s3
         WHERE s3.recording_id = rec.id AND length(trim(coalesce(s3.speaker_label, ''))) > 0
       )) as speaker_labels_csv
     FROM (
       SELECT r.id
       FROM recordings r
       INNER JOIN recording_shares sh ON sh.recording_id = r.id AND sh.workspace_id = r.workspace_id
       WHERE sh.shared_with_user_id = ?
         ${sharedWhereFragments.join('\n         ')}
       ORDER BY COALESCE(r.started_at, r.created_at) DESC, r.id DESC
       LIMIT ?
     ) page
     INNER JOIN recordings rec ON rec.id = page.id
     LEFT JOIN users u ON u.id = rec.user_id
     ORDER BY COALESCE(rec.started_at, rec.created_at) DESC, rec.id DESC`
      )
        .bind(...sharedBinds)
        .all<{
          id: string;
          workspace_id: string;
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
          merged_r2_key: string | null;
          merged_at: number | null;
          owner_name: string | null;
          owner_email: string | null;
          transcript_segment_count: number;
          transcript_end_ms: number | null;
          speaker_labels_csv: string | null;
        }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS total
         FROM recordings r
         INNER JOIN recording_shares sh ON sh.recording_id = r.id AND sh.workspace_id = r.workspace_id
         WHERE sh.shared_with_user_id = ?
           ${sharedCountWhereFragments.join('\n           ')}`
      )
        .bind(...sharedCountBinds)
        .first<{ total: number }>(),
    ]);

    const rawShared = sharedRows.results ?? [];
    const sharedMore = rawShared.length > pageLimit;
    const sharedSlice = sharedMore ? rawShared.slice(0, pageLimit) : rawShared;
    const sharedLast = sharedSlice[sharedSlice.length - 1];
    const sharedNext =
      sharedMore && sharedLast
        ? { sortTs: sharedLast.started_at ?? sharedLast.created_at, id: sharedLast.id }
        : null;

    return c.json({
      recordings: sharedSlice.map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        title: r.title,
        sourceTabTitle: r.source_tab_title,
        sourceUrl: r.source_url,
        status: r.status,
        captureMode: r.capture_mode,
        expectedParts: r.expected_parts,
        uploadedParts: r.uploaded_parts,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        durationSec: recordingWallDurationSec(r.started_at, r.ended_at),
        createdAt: r.created_at,
        mergedR2Key: r.merged_r2_key,
        mergedAt: r.merged_at,
        transcriptSegmentCount: r.transcript_segment_count,
        transcriptEndMs:
          r.transcript_segment_count > 0 && r.transcript_end_ms != null && r.transcript_end_ms > 0
            ? r.transcript_end_ms
            : null,
        speakerLabels: speakerLabelsFromSubqueryCsv(r.speaker_labels_csv),
        recordedByName: r.owner_name,
        recordedByEmail: r.owner_email,
      })),
      nextCursor: sharedNext,
      totalCount: Math.max(0, Number(sharedCountRow?.total ?? 0)),
    });
  }

  /** Recordings belong to the workspace: a removed member no longer lists their own. */
  if (!(await isWorkspaceMember(c.env.DB, b.workspaceId, d1UserId))) {
    return c.json({ recordings: [], nextCursor: null, totalCount: 0 });
  }

  const mineWhereFragments: string[] = [];
  const mineBinds: unknown[] = [b.workspaceId, d1UserId];
  if (hasCursor) {
    mineWhereFragments.push(
      `AND (
        COALESCE(r.started_at, r.created_at) < ?
        OR (COALESCE(r.started_at, r.created_at) = ? AND r.id < ?)
      )`
    );
    mineBinds.push(cursorTs!, cursorTs!, cursorId!);
  }
  if (searchNeedle.length > 0) {
    mineWhereFragments.push(
      `AND (
        instr(lower(coalesce(r.title,'')), lower(?)) > 0
        OR instr(lower(coalesce(r.source_tab_title,'')), lower(?)) > 0
        OR instr(lower(coalesce(r.source_url,'')), lower(?)) > 0
      )`
    );
    mineBinds.push(searchNeedle, searchNeedle, searchNeedle);
  }
  mineBinds.push(fetchLimit);

  /**
   * Cursor-free workspace-total count for the meetings header (search filter is respected so the
   * label tracks the search box; pagination is intentionally ignored so the number reflects the
   * full scope, not just the loaded page).
   */
  const mineCountWhereFragments: string[] = [];
  const mineCountBinds: unknown[] = [b.workspaceId, d1UserId];
  if (searchNeedle.length > 0) {
    mineCountWhereFragments.push(
      `AND (
        instr(lower(coalesce(r.title,'')), lower(?)) > 0
        OR instr(lower(coalesce(r.source_tab_title,'')), lower(?)) > 0
        OR instr(lower(coalesce(r.source_url,'')), lower(?)) > 0
      )`
    );
    mineCountBinds.push(searchNeedle, searchNeedle, searchNeedle);
  }

  const [mineRows, mineCountRow] = await Promise.all([
    c.env.DB.prepare(
      /** Page of ids first, then per-row segment aggregates (see the shared-scope query above). */
      `SELECT
       rec.id, rec.workspace_id, rec.title, rec.source_tab_title, rec.source_url, rec.status, rec.capture_mode,
       rec.expected_parts, rec.uploaded_parts, rec.started_at, rec.ended_at, rec.created_at,
       rec.merged_r2_key, rec.merged_at,
       (SELECT COUNT(*) FROM recording_transcript_segments s WHERE s.recording_id = rec.id) as transcript_segment_count,
       (SELECT MAX(s.end_ms) FROM recording_transcript_segments s WHERE s.recording_id = rec.id) as transcript_end_ms,
       (SELECT group_concat(lbl, char(31)) FROM (
         SELECT DISTINCT trim(speaker_label) AS lbl
         FROM recording_transcript_segments s3
         WHERE s3.recording_id = rec.id AND length(trim(coalesce(s3.speaker_label, ''))) > 0
       )) as speaker_labels_csv
     FROM (
       SELECT r.id
       FROM recordings r
       WHERE r.workspace_id = ? AND r.user_id = ?
         ${mineWhereFragments.join('\n         ')}
       ORDER BY COALESCE(r.started_at, r.created_at) DESC, r.id DESC
       LIMIT ?
     ) page
     INNER JOIN recordings rec ON rec.id = page.id
     ORDER BY COALESCE(rec.started_at, rec.created_at) DESC, rec.id DESC`
    )
      .bind(...mineBinds)
      .all<{
        id: string;
        workspace_id: string;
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
        merged_r2_key: string | null;
        merged_at: number | null;
        transcript_segment_count: number;
        transcript_end_ms: number | null;
        speaker_labels_csv: string | null;
      }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM recordings r
       WHERE r.workspace_id = ? AND r.user_id = ?
         ${mineCountWhereFragments.join('\n         ')}`
    )
      .bind(...mineCountBinds)
      .first<{ total: number }>(),
  ]);

  const rawMine = mineRows.results ?? [];
  const mineMore = rawMine.length > pageLimit;
  const mineSlice = mineMore ? rawMine.slice(0, pageLimit) : rawMine;
  const mineLast = mineSlice[mineSlice.length - 1];
  const mineNext =
    mineMore && mineLast ? { sortTs: mineLast.started_at ?? mineLast.created_at, id: mineLast.id } : null;

  return c.json({
    recordings: mineSlice.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      title: r.title,
      sourceTabTitle: r.source_tab_title,
      sourceUrl: r.source_url,
      status: r.status,
      captureMode: r.capture_mode,
      expectedParts: r.expected_parts,
      uploadedParts: r.uploaded_parts,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      durationSec: recordingWallDurationSec(r.started_at, r.ended_at),
      createdAt: r.created_at,
      mergedR2Key: r.merged_r2_key,
      mergedAt: r.merged_at,
      transcriptSegmentCount: r.transcript_segment_count,
      transcriptEndMs:
        r.transcript_segment_count > 0 && r.transcript_end_ms != null && r.transcript_end_ms > 0
          ? r.transcript_end_ms
          : null,
      speakerLabels: speakerLabelsFromSubqueryCsv(r.speaker_labels_csv),
      recordedByName: null,
      recordedByEmail: null,
    })),
    nextCursor: mineNext,
    totalCount: Math.max(0, Number(mineCountRow?.total ?? 0)),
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
    `SELECT r.id, r.user_id, r.title, r.source_tab_title, r.source_url, r.status, r.r2_prefix, r.expected_parts, r.uploaded_parts, r.started_at, r.ended_at, r.capture_mode, r.created_at, r.summary_markdown, r.transcript_markdown, r.ai_summary_markdown, r.merged_r2_key, r.merged_at, r.merge_error, r.ui_language_id, r.updated_at,
            u.name AS owner_name, u.email AS owner_email
     FROM recordings r
     LEFT JOIN users u ON u.id = r.user_id
     WHERE r.id = ?1 AND r.workspace_id = ?2`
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
      summary_markdown: string | null;
      transcript_markdown: string | null;
      ai_summary_markdown: string | null;
      merged_r2_key: string | null;
      merged_at: number | null;
      merge_error: string | null;
      updated_at: number | null;
      ui_language_id: string;
      owner_name: string | null;
      owner_email: string | null;
    }>();
  if (!r) {
    return c.json({ error: 'Not found' }, 404);
  }
  const allowed = await viewerCanAccessWorkspaceRecording(
    c.env.DB,
    b.workspaceId,
    r.id,
    r.user_id,
    map.d1_user_id
  );
  if (!allowed) {
    return c.json({ error: 'Not found' }, 404);
  }
  /**
   * False when the recording was shared with the viewer from a workspace they aren't in. Ask Paper
   * then asks about it from a thread in the viewer's own workspace (see agent `checkRecordingAttachable`).
   */
  const viewerIsWorkspaceMember = await isWorkspaceMember(c.env.DB, b.workspaceId, map.d1_user_id);
  const canMutateRecording = r.user_id === map.d1_user_id && viewerIsWorkspaceMember;
  const participantRows = await c.env.DB.prepare(
    `SELECT email FROM recording_participant_invites WHERE recording_id = ?1 ORDER BY created_at ASC`
  )
    .bind(r.id)
    .all<{ email: string }>();
  const participantEmails = (participantRows.results ?? [])
    .map((x) => x.email.trim())
    .filter((e) => e.length > 0);
  /**
   * Google Calendar event matched at start (title and attendees, display only). Shown to the recorder
   * and to workspace members who can see the recording; not to people it was shared with from outside.
   */
  const calendarEvent =
    canMutateRecording || viewerIsWorkspaceMember ? await readRecordingCalendarEvent(c.env.DB, r.id) : null;
  const baseSegmentRows: DbSegmentRow[] = await loadAllRecordingSegments(c.env.DB, r.id);

  const variantLocaleRows = await c.env.DB.prepare(
    'SELECT language_id FROM recording_language_variants WHERE recording_id = ?1 ORDER BY language_id ASC'
  )
    .bind(r.id)
    .all<{ language_id: string }>();
  const availableTranslationLocales = (variantLocaleRows.results ?? []).map((x) => x.language_id.trim());

  // Moments the recorder marked while recording (extension 1.2.0+), on the transcript timeline.
  const momentRows = await c.env.DB.prepare(
    'SELECT id, offset_ms, label FROM recording_moments WHERE recording_id = ?1 ORDER BY offset_ms ASC, id ASC LIMIT 500'
  )
    .bind(r.id)
    .all<{ id: string; offset_ms: number; label: string | null }>();
  const moments = (momentRows.results ?? []).map((m) => ({ id: m.id, offsetMs: m.offset_ms, label: m.label }));

  const variantRow = await c.env.DB
    .prepare(
      `SELECT title, summary_markdown, segments_json FROM recording_language_variants WHERE recording_id = ?1 AND language_id = ?2`
    )
    .bind(r.id, r.ui_language_id)
    .first<{ title: string | null; summary_markdown: string; segments_json: string }>();

  let displayTitle = r.title;
  let displaySummaryMarkdown = r.summary_markdown;
  let displayAiSummaryMarkdown = r.ai_summary_markdown;
  let displayTranscriptMarkdown = r.transcript_markdown;
  let displayRows: DbSegmentRow[] = baseSegmentRows;

  if (variantRow) {
    displayTitle = variantRow.title != null && variantRow.title.trim().length > 0 ? variantRow.title : r.title;
    displaySummaryMarkdown = variantRow.summary_markdown;
    displayAiSummaryMarkdown = null;
    displayTranscriptMarkdown = null;
    try {
      type StoredSeg = {
        id: string;
        sequence: number;
        startMs: number;
        endMs: number;
        text: string;
        speakerLabel: string | null;
        sttModel?: string | null;
        createdAt?: number;
      };
      const parsed = JSON.parse(variantRow.segments_json) as StoredSeg[];
      if (Array.isArray(parsed)) {
        displayRows = parsed.map((s) => ({
          id: typeof s.id === 'string' ? s.id : crypto.randomUUID(),
          sequence: s.sequence,
          start_ms: s.startMs,
          end_ms: s.endMs,
          text: s.text,
          speaker_label: s.speakerLabel,
          stt_model: s.sttModel ?? null,
          created_at:
            typeof s.createdAt === 'number' && Number.isFinite(s.createdAt)
              ? s.createdAt
              : Math.floor(Date.now() / 1000),
        }));
      }
    } catch {
      displayRows = baseSegmentRows;
    }
  }

  return c.json({
    id: r.id,
    title: displayTitle,
    sourceTabTitle: r.source_tab_title,
    sourceUrl: r.source_url,
    status: r.status,
    r2Prefix: r.r2_prefix,
    expectedParts: r.expected_parts,
    uploadedParts: r.uploaded_parts,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    durationSec: recordingWallDurationSec(r.started_at, r.ended_at),
    captureMode: r.capture_mode,
    createdAt: r.created_at,
    summaryMarkdown: displaySummaryMarkdown,
    transcriptMarkdown: displayTranscriptMarkdown,
    aiSummaryMarkdown: displayAiSummaryMarkdown,
    mergedR2Key: r.merged_r2_key,
    mergedAt: r.merged_at,
    mergeError: r.merge_error,
    updatedAt: r.updated_at,
    canMutateRecording,
    viewerIsWorkspaceMember,
    recordedByName: r.owner_name,
    recordedByEmail: r.owner_email,
    participantEmails,
    calendarEvent,
    uiLanguageId: r.ui_language_id,
    availableTranslationLocales,
    moments,
    transcriptSegments: displayRows.map((s) => ({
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

const recordingUpdateSummaryBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
  summaryMarkdown: z.string().max(200_000),
});

/** Web: persist user-edited summary markdown on a recording. */
app.post('/recording/update-summary', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingUpdateSummaryBody.safeParse(raw);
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
  const rec = await c.env.DB.prepare(
    'SELECT id, user_id, status, ui_language_id FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(b.recordingId, b.workspaceId)
    .first<{ id: string; user_id: string; status: string; ui_language_id: string }>();
  if (!rec || !(await viewerOwnsWorkspaceRecording(c.env.DB, b.workspaceId, rec.user_id, map.d1_user_id))) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (rec.status === 'uploading') {
    return c.json({ error: 'Recording is still uploading' }, 409);
  }
  const now = Math.floor(Date.now() / 1000);
  const variantHit = await c.env.DB.prepare(
    'SELECT language_id FROM recording_language_variants WHERE recording_id = ?1 AND language_id = ?2 LIMIT 1'
  )
    .bind(b.recordingId, rec.ui_language_id)
    .first<{ language_id: string }>();
  if (variantHit) {
    await c.env.DB.prepare(
      'UPDATE recording_language_variants SET summary_markdown = ?1, updated_at = ?2 WHERE recording_id = ?3 AND language_id = ?4'
    )
      .bind(b.summaryMarkdown, now, b.recordingId, variantHit.language_id)
      .run();
  } else {
    await c.env.DB.prepare(
      'UPDATE recordings SET summary_markdown = ?1, updated_at = ?2 WHERE id = ?3 AND workspace_id = ?4'
    )
      .bind(b.summaryMarkdown, now, b.recordingId, b.workspaceId)
      .run();
  }
  return c.json({ ok: true });
});

const recordingUpdateTitleBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
  title: z.string().min(1).max(512),
});

/** Web: set display title on a recording. */
app.post('/recording/update-title', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingUpdateTitleBody.safeParse(raw);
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
  const rec = await c.env.DB.prepare(
    'SELECT id, user_id, ui_language_id FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(b.recordingId, b.workspaceId)
    .first<{ id: string; user_id: string; ui_language_id: string }>();
  if (!rec || !(await viewerOwnsWorkspaceRecording(c.env.DB, b.workspaceId, rec.user_id, map.d1_user_id))) {
    return c.json({ error: 'Not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  const title = b.title.trim();
  await c.env.DB.prepare(
    'UPDATE recordings SET title = ?1, updated_at = ?2 WHERE id = ?3 AND workspace_id = ?4'
  )
    .bind(title, now, b.recordingId, b.workspaceId)
    .run();
  const variantHit = await c.env.DB.prepare(
    'SELECT language_id FROM recording_language_variants WHERE recording_id = ?1 AND language_id = ?2 LIMIT 1'
  )
    .bind(b.recordingId, rec.ui_language_id)
    .first<{ language_id: string }>();
  if (variantHit) {
    await c.env.DB.prepare(
      'UPDATE recording_language_variants SET title = ?1, updated_at = ?2 WHERE recording_id = ?3 AND language_id = ?4'
    )
      .bind(title, now, b.recordingId, variantHit.language_id)
      .run();
  }
  return c.json({ ok: true });
});

const recordingDeleteBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingIds: z.array(z.string().min(1)).min(1).max(50),
});

/** Web: delete recordings (D1 cascade + R2 parts). */
app.post('/recording/delete', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingDeleteBody.safeParse(raw);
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
  const d1UserId = map.d1_user_id;
  if (!(await isWorkspaceMember(c.env.DB, b.workspaceId, d1UserId))) {
    return c.json({ error: 'Not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  const stmts: D1PreparedStatement[] = [];
  const prefixes: string[] = [];
  const deleted: string[] = [];
  for (const recordingId of new Set(b.recordingIds)) {
    const rec = await c.env.DB.prepare(
      'SELECT id, r2_prefix, merged_r2_key, browser_speech_r2_key FROM recordings WHERE id = ?1 AND workspace_id = ?2 AND user_id = ?3'
    )
      .bind(recordingId, b.workspaceId, d1UserId)
      .first<{
        id: string;
        r2_prefix: string | null;
        merged_r2_key: string | null;
        browser_speech_r2_key: string | null;
      }>();
    if (!rec) continue;
    /**
     * Audio is purged by the R2 delete outbox (cron), written in the same batch as the row delete,
     * so a failed or cut-off R2 call can never orphan objects whose keys lived only in D1.
     */
    const parts = await c.env.DB.prepare('SELECT DISTINCT r2_key FROM recording_parts WHERE recording_id = ?1')
      .bind(recordingId)
      .all<{ r2_key: string }>();
    const recPrefixes = r2CleanupPrefixesForRecording(
      rec,
      (parts.results ?? []).map((row) => row.r2_key)
    );
    for (const prefix of recPrefixes) {
      stmts.push(enqueueR2PrefixDeleteStmt(c.env.DB, prefix, now));
      prefixes.push(prefix);
    }
    stmts.push(
      c.env.DB.prepare('DELETE FROM recordings WHERE id = ?1 AND workspace_id = ?2 AND user_id = ?3').bind(
        recordingId,
        b.workspaceId,
        d1UserId
      )
    );
    deleted.push(recordingId);
  }
  if (stmts.length > 0) {
    await c.env.DB.batch(stmts);
  }
  if (deleted.length > 0) {
    /** Best effort, after the response: R2 purge now (cron retries) + search-vector purge in jobs. */
    const background = (async () => {
      try {
        await processPendingR2Deletes(c.env, prefixes);
      } catch (e) {
        console.warn('[recording/delete] immediate R2 cleanup failed; cron will retry', e);
      }
      for (const recordingId of deleted) {
        try {
          const ev = recordingEmbeddingsPurgeSchema.safeParse({
            type: 'recording.embeddings.purge',
            workspaceId: b.workspaceId,
            recordingId,
            idempotencyKey: `rec-embed-purge-${recordingId}`,
            occurredAt: new Date().toISOString(),
          });
          if (!ev.success) continue;
          const q = await lpushDomainEvent(c.env, ev.data);
          if (!q.ok) {
            console.warn('[recording/delete] embeddings purge not enqueued', recordingId, q.error);
          }
        } catch (e) {
          console.warn('[recording/delete] embeddings purge enqueue threw', recordingId, e);
        }
      }
    })();
    runInBackground(c, background);
  }
  return c.json({ ok: true });
});

const recordingShareBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
  sharedWithUserIds: z.array(z.string().min(1)).max(50),
});

/** Web: grant workspace teammates access to a recording (appears in their "Shared with me"). */
app.post('/recording/share', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingShareBody.safeParse(raw);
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
  const rec = await c.env.DB.prepare(
    'SELECT id, user_id FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(b.recordingId, b.workspaceId)
    .first<{ id: string; user_id: string }>();
  if (!rec || !(await viewerOwnsWorkspaceRecording(c.env.DB, b.workspaceId, rec.user_id, map.d1_user_id))) {
    return c.json({ error: 'Not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  const seen = new Set<string>();
  for (const targetId of b.sharedWithUserIds) {
    if (seen.has(targetId)) continue;
    seen.add(targetId);
    /** Team snapshot uses D1 `user_id`; clients may also send NextAuth `web_user_id`. */
    const targetRow = await c.env.DB.prepare(
      'SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1 OR d1_user_id = ?1 LIMIT 1'
    )
      .bind(targetId)
      .first<{ d1_user_id: string }>();
    if (!targetRow) continue;
    const targetD1 = targetRow.d1_user_id;
    if (targetD1 === rec.user_id) continue;
    const member = await c.env.DB.prepare(
      'SELECT 1 AS ok FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2 LIMIT 1'
    )
      .bind(b.workspaceId, targetD1)
      .first<{ ok: number }>();
    if (!member) continue;
    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO recording_shares (id, recording_id, workspace_id, shared_with_user_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5)`
    )
      .bind(id, rec.id, b.workspaceId, targetD1, now)
      .run();
  }
  return c.json({ ok: true });
});

const recordingListSharesBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
});

/** Web: who can already open this recording (recorder only). `userId` is D1 id (same as team snapshot members). */
app.post('/recording/list-shares', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingListSharesBody.safeParse(raw);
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
  const rec = await c.env.DB.prepare(
    'SELECT id, user_id FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(b.recordingId, b.workspaceId)
    .first<{ id: string; user_id: string }>();
  if (!rec || !(await viewerOwnsWorkspaceRecording(c.env.DB, b.workspaceId, rec.user_id, map.d1_user_id))) {
    return c.json({ error: 'Not found' }, 404);
  }
  const rows = await c.env.DB.prepare(
    `SELECT sh.shared_with_user_id AS userId, u.email, u.name
     FROM recording_shares sh
     JOIN users u ON u.id = sh.shared_with_user_id
     WHERE sh.recording_id = ?1 AND sh.workspace_id = ?2
     ORDER BY lower(u.email) ASC`
  )
    .bind(rec.id, b.workspaceId)
    .all<{ userId: string; email: string; name: string | null }>();
  return c.json({ sharedWith: rows.results ?? [] });
});

const recordingRequeueSttBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
  openRouterSttModel: z.string().min(1).max(160).optional(),
});

/** Web: clear transcript, set processing, enqueue STT again (optional model override). */
app.post('/recording/requeue-stt', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingRequeueSttBody.safeParse(raw);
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
  const rec = await c.env.DB.prepare(
    'SELECT id, user_id, r2_prefix, expected_parts, started_at, ended_at, status FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(b.recordingId, b.workspaceId)
    .first<{
      id: string;
      user_id: string;
      r2_prefix: string | null;
      expected_parts: number | null;
      started_at: number | null;
      ended_at: number | null;
      status: string;
    }>();
  // Only the recorder, while still a member: Regenerate spends the workspace's OpenRouter key.
  if (!rec || !(await viewerOwnsWorkspaceRecording(c.env.DB, b.workspaceId, rec.user_id, map.d1_user_id))) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (!rec.r2_prefix) {
    return c.json({ error: 'Recording has no media prefix' }, 400);
  }
  // Regenerate deletes the transcript, summary and translations before the job runs. When the job
  // cannot get an OpenRouter key (Paper Cloud workspace without one, or a key that can't be read),
  // refuse now instead of wiping a recording the job will then fail on. A missing platform key in
  // the Worker is not checked: on self-host the jobs process has its own.
  const key = await resolveOpenRouterKey(c.env, b.workspaceId);
  if (!key.ok && key.code !== 'platform_key_missing') {
    return c.json({ error: key.message, code: key.code }, 409);
  }
  const now = Math.floor(Date.now() / 1000);
  const resetStmts: D1PreparedStatement[] = [];
  if (rec.status === 'uploading') {
    // Allow recovering a recording whose extension died mid-capture (no part for 10+ minutes).
    const last = await c.env.DB.prepare('SELECT updated_at, uploaded_parts FROM recordings WHERE id = ?1')
      .bind(rec.id)
      .first<{ updated_at: number; uploaded_parts: number }>();
    if (!last || now - last.updated_at < 600 || last.uploaded_parts < 1) {
      return c.json({ error: 'Recording is still uploading' }, 409);
    }
    rec.expected_parts = last.uploaded_parts;
    resetStmts.push(
      c.env.DB.prepare('UPDATE recordings SET expected_parts = ?1, ended_at = COALESCE(ended_at, ?2) WHERE id = ?3').bind(
        last.uploaded_parts,
        last.updated_at,
        rec.id
      )
    );
  }

  /**
   * One transaction: a failure part-way can no longer leave the transcript wiped while the row
   * still says `ready`. Regenerate also drops the per-part STT cache (and the event says
   * `retranscribe`) so every part is transcribed again, with the chosen model when one is set.
   */
  resetStmts.push(
    c.env.DB.prepare('DELETE FROM recording_language_variants WHERE recording_id = ?1').bind(rec.id),
    c.env.DB.prepare('DELETE FROM recording_transcript_segments WHERE recording_id = ?1').bind(rec.id),
    c.env.DB.prepare('DELETE FROM recording_part_stt WHERE recording_id = ?1').bind(rec.id),
    c.env.DB.prepare(
      'UPDATE recordings SET status = ?1, updated_at = ?2, processing_since = ?2, summary_markdown = NULL, transcript_markdown = NULL, ai_summary_markdown = NULL, summary_email_sent_at = NULL, ui_language_id = ?3, stt_attempts = 0, merge_error = NULL WHERE id = ?4'
    ).bind('processing', now, 'en-global', rec.id)
  );
  await c.env.DB.batch(resetStmts);

  const wallClockSec =
    rec.started_at != null && rec.ended_at != null && rec.ended_at > rec.started_at
      ? rec.ended_at - rec.started_at
      : undefined;

  const ev = recordingTranscriptionRequestedSchema.safeParse({
    type: 'recording.transcription.requested',
    workspaceId: b.workspaceId,
    recordingId: b.recordingId,
    r2Prefix: rec.r2_prefix,
    idempotencyKey: `rec-tx-${b.recordingId}-re-${now}`,
    occurredAt: new Date().toISOString(),
    retranscribe: true,
    ...(rec.expected_parts != null ? { expectedParts: rec.expected_parts } : {}),
    ...(wallClockSec != null ? { recordingWallClockSec: wallClockSec } : {}),
    ...(b.openRouterSttModel != null ? { openRouterSttModel: b.openRouterSttModel } : {}),
  });
  if (!ev.success) {
    return c.json({ error: 'Invalid event', details: ev.error.flatten() }, 500);
  }
  const q = await lpushDomainEvent(c.env, ev.data);
  if (!q.configured) {
    await c.env.DB.prepare('UPDATE recordings SET status = ?1, updated_at = ?2 WHERE id = ?3')
      .bind('failed', now, rec.id)
      .run();
    return c.json(
      {
        ok: false,
        error: q.error ?? 'Enqueue not configured (set PAPER_ENQUEUE_BASE_URL + jobs sidecar)',
      },
      503
    );
  }
  if (!q.ok) {
    // Jobs bridge outage: like finalize, stay `processing`; the scheduled reconciler re-drives STT
    // (the part-STT cache is already cleared, so that run transcribes every part again).
    console.error('[recording/requeue-stt] enqueue failed', { recordingId: rec.id, error: q.error });
    await c.env.DB.prepare("UPDATE recordings SET merge_error = ?1 WHERE id = ?2 AND status = 'processing'")
      .bind('Transcription queue unreachable; will retry.', rec.id)
      .run();
    return c.json({ ok: true, enqueue: { failed: true, error: q.error ?? 'POST /enqueue did not return 200/202' } });
  }
  return c.json({ ok: true });
});

const recordingSetUiLanguageBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
  languageId: z.string().min(1).max(64),
});

/** Web: persist selected display language (variant rows are optional; missing variant falls back to canonical STT rows). */
app.post('/recording/set-ui-language', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingSetUiLanguageBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  if (!isKnownMeetingLanguageId(b.languageId)) {
    return c.json({ error: 'Unknown language id' }, 400);
  }
  const map = await c.env.DB.prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(b.webUserId)
    .first<{ d1_user_id: string }>();
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const rec = await c.env.DB.prepare(
    'SELECT id, user_id FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(b.recordingId, b.workspaceId)
    .first<{ id: string; user_id: string }>();
  if (!rec || !(await viewerOwnsWorkspaceRecording(c.env.DB, b.workspaceId, rec.user_id, map.d1_user_id))) {
    return c.json({ error: 'Not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    'UPDATE recordings SET ui_language_id = ?1, updated_at = ?2 WHERE id = ?3 AND workspace_id = ?4'
  )
    .bind(b.languageId, now, b.recordingId, b.workspaceId)
    .run();
  return c.json({ ok: true });
});

const recordingTranslateLocaleBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
  languageId: z.string().min(1).max(64),
});

/** Web: translate canonical summary + transcript into a locale (LLM). Does not run STT. */
app.post('/recording/translate-locale', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingTranslateLocaleBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  if (!isKnownMeetingLanguageId(b.languageId)) {
    return c.json({ error: 'Unknown language id' }, 400);
  }
  const targetLabel = meetingLanguageLabel(b.languageId);
  if (!targetLabel) {
    return c.json({ error: 'Unknown language id' }, 400);
  }
  const map = await c.env.DB.prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(b.webUserId)
    .first<{ d1_user_id: string }>();
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const rec = await c.env.DB.prepare(
    `SELECT r.id, r.user_id, r.title, r.status, r.summary_markdown, r.ai_summary_markdown
     FROM recordings r
     WHERE r.id = ?1 AND r.workspace_id = ?2`
  )
    .bind(b.recordingId, b.workspaceId)
    .first<{
      id: string;
      user_id: string;
      title: string | null;
      status: string;
      summary_markdown: string | null;
      ai_summary_markdown: string | null;
    }>();
  // Only the recorder, while still a member: translating spends the workspace's OpenRouter key.
  if (!rec || !(await viewerOwnsWorkspaceRecording(c.env.DB, b.workspaceId, rec.user_id, map.d1_user_id))) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (rec.status !== 'ready') {
    return c.json({ error: 'Recording is not ready to translate' }, 409);
  }
  const baseRows: DbSegmentRow[] = await loadAllRecordingSegments(c.env.DB, rec.id);
  const canonical: CanonicalSegment[] = baseRows.map(segmentRowToCanonical);
  const hasSummary =
    Boolean(rec.summary_markdown?.trim()) || Boolean(rec.ai_summary_markdown?.trim());
  if (!hasSummary && canonical.length === 0) {
    return c.json({ error: 'No summary or transcript to translate' }, 400);
  }
  // The recording's workspace pays (its own OpenRouter key when it has one).
  const key = await resolveOpenRouterKey(c.env, b.workspaceId);
  if (!key.ok) {
    return c.json({ ok: false, error: key.message, code: key.code }, openRouterKeyFailureStatus(key));
  }
  try {
    const translated = await translateRecordingLocale(c.env, key.credential, {
      targetLanguageLabel: targetLabel,
      title: rec.title,
      summaryMarkdown: rec.summary_markdown,
      aiSummaryMarkdown: rec.ai_summary_markdown,
      segments: canonical,
    });
    const now = Math.floor(Date.now() / 1000);
    const segmentsPayload = translated.segments.map((s) => ({
      id: s.id,
      sequence: s.sequence,
      startMs: s.startMs,
      endMs: s.endMs,
      text: s.text,
      speakerLabel: s.speakerLabel,
      sttModel: s.sttModel ?? null,
      createdAt: typeof s.createdAt === 'number' && Number.isFinite(s.createdAt) ? s.createdAt : now,
    }));
    const segmentsJson = JSON.stringify(segmentsPayload);
    await c.env.DB.prepare(
      `INSERT INTO recording_language_variants (recording_id, language_id, title, summary_markdown, segments_json, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(recording_id, language_id) DO UPDATE SET
         title = excluded.title,
         summary_markdown = excluded.summary_markdown,
         segments_json = excluded.segments_json,
         updated_at = excluded.updated_at`
    )
      .bind(
        rec.id,
        b.languageId,
        translated.title,
        translated.summaryMarkdown,
        segmentsJson,
        now
      )
      .run();
    await c.env.DB.prepare(
      'UPDATE recordings SET ui_language_id = ?1, updated_at = ?2 WHERE id = ?3 AND workspace_id = ?4'
    )
      .bind(b.languageId, now, b.recordingId, b.workspaceId)
      .run();
    return c.json({ ok: true });
  } catch (e) {
    if (isOpenRouterKeyRejectedError(e)) {
      return c.json({ ok: false, error: e.message, code: e.code }, 402);
    }
    const msg = e instanceof Error ? e.message : String(e);
    return c.json({ ok: false, error: msg.slice(0, 2_000) }, 502);
  }
});

const recordingPartBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
  partIndex: z.number().int().min(0),
});

/** Next.js: stream one uploaded recording part from R2 for in-browser playback. */
app.post('/recording/part', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  if (!hasWritableR2Storage(c.env)) {
    return c.json({ error: 'R2 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingPartBody.safeParse(raw);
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
  const rec = await c.env.DB.prepare('SELECT id, user_id FROM recordings WHERE id = ?1 AND workspace_id = ?2')
    .bind(b.recordingId, b.workspaceId)
    .first<{ id: string; user_id: string }>();
  if (!rec) {
    return c.json({ error: 'Not found' }, 404);
  }
  const allowed = await viewerCanAccessWorkspaceRecording(
    c.env.DB,
    b.workspaceId,
    rec.id,
    rec.user_id,
    map.d1_user_id
  );
  if (!allowed) {
    return c.json({ error: 'Not found' }, 404);
  }
  const row = await c.env.DB.prepare(
    `SELECT r2_key FROM recording_parts WHERE recording_id = ?1 AND part_index = ?2 AND upload_status = 'uploaded'`
  )
    .bind(rec.id, b.partIndex)
    .first<{ r2_key: string }>();
  if (!row) {
    return c.json({ error: 'Part not found' }, 404);
  }
  const obj = await getR2Object(c.env, row.r2_key);
  if (!obj) {
    return c.json({ error: 'Object missing' }, 404);
  }
  const ct = obj.contentType ?? 'video/webm';
  return new Response(obj.body, {
    headers: {
      'Content-Type': ct,
      'Cache-Control': 'private, max-age=300',
    },
  });
});

const recordingFullBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  recordingId: z.string().min(1),
});

/** Next.js: stream the merged full WebM (`merged_r2_key`) for continuous playback. */
app.post('/recording/full', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  if (!hasWritableR2Storage(c.env)) {
    return c.json({ error: 'R2 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = recordingFullBody.safeParse(raw);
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
  const rec = await c.env.DB.prepare(
    'SELECT id, user_id, r2_prefix, merged_r2_key FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(b.recordingId, b.workspaceId)
    .first<{ id: string; user_id: string; r2_prefix: string | null; merged_r2_key: string | null }>();
  if (!rec) {
    return c.json({ error: 'Not found' }, 404);
  }
  const allowed = await viewerCanAccessWorkspaceRecording(
    c.env.DB,
    b.workspaceId,
    rec.id,
    rec.user_id,
    map.d1_user_id
  );
  if (!allowed) {
    return c.json({ error: 'Not found' }, 404);
  }
  if (!rec.merged_r2_key) {
    return c.json({ error: 'Merged recording not ready yet' }, 404);
  }

  /**
   * Stream sentinel: no merged WebM exists in R2. Stream-concat ordered `recording_parts` on the
   * fly using a lazy chain (one R2 fetch open at a time). Total `Content-Length` comes from the
   * stored object sizes so the browser progress bar is accurate. Range/seek is not
   * supported in v1 — the browser plays linearly. Legacy recordings with a real
   * `merged_r2_key` still play via the R2 GET branch below.
   */
  if (isStreamSentinelKey(rec.merged_r2_key)) {
    const rows = await c.env.DB.prepare(
      `SELECT r2_key, size_bytes, part_index FROM recording_parts
       WHERE recording_id = ?1 AND upload_status = 'uploaded'
       ORDER BY part_index ASC`
    )
      .bind(rec.id)
      .all<{ r2_key: string; size_bytes: number | null; part_index: number }>();
    let list = rows.results ?? [];
    if (list.length === 0) {
      return c.json({ error: 'No uploaded parts' }, 404);
    }
    /**
     * `Content-Length` must match the bytes we actually send: the chain skips parts whose object
     * is missing, so size the response from one R2 listing of the prefix (sizes as stored) and
     * drop parts that are not there. If the listing fails, send no length rather than a wrong one.
     */
    let totalBytes = 0;
    let allSizesKnown = false;
    const prefixDir = rec.r2_prefix ? `${rec.r2_prefix.replace(/\/+$/, '')}/` : null;
    if (prefixDir && list.every((row) => row.r2_key.startsWith(prefixDir))) {
      try {
        const sizes = new Map<string, number>();
        let cursor: string | undefined;
        let pages = 0;
        do {
          const page = await listR2Objects(c.env, prefixDir, cursor);
          for (const o of page.objects) sizes.set(o.key, o.size);
          cursor = page.cursor;
          pages += 1;
        } while (cursor && pages < 50);
        if (!cursor) {
          list = list.filter((row) => sizes.has(row.r2_key));
          if (list.length === 0) {
            return c.json({ error: 'No uploaded parts' }, 404);
          }
          totalBytes = list.reduce((sum, row) => sum + (sizes.get(row.r2_key) ?? 0), 0);
          allSizesKnown = true;
        }
      } catch (e) {
        console.warn('[recording/full] part listing failed; streaming without Content-Length', e);
      }
    }
    const env = c.env;
    const factories = list.map((row) => async () => {
      const o = await getR2Object(env, row.r2_key);
      return o?.body ?? null;
    });
    const stream = chainLazyReadableByteStreams(factories);
    const headers: Record<string, string> = {
      'Content-Type': 'video/webm',
      'Cache-Control': 'private, max-age=300',
      'Accept-Ranges': 'none',
    };
    if (allSizesKnown && totalBytes > 0) {
      headers['Content-Length'] = String(totalBytes);
    }
    return new Response(stream, { headers });
  }

  const obj = await getR2Object(c.env, rec.merged_r2_key);
  if (!obj) {
    return c.json({ error: 'Object missing' }, 404);
  }
  const ct = obj.contentType ?? 'video/webm';
  return new Response(obj.body, {
    headers: {
      'Content-Type': ct,
      'Cache-Control': 'private, max-age=300',
    },
  });
});

const workspaceTeamSnapshotBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
});

async function d1UserForWeb(db: NonNullable<PaperBindings['DB']>, webUserId: string) {
  return db
    .prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(webUserId)
    .first<{ d1_user_id: string }>();
}

async function workspaceRole(
  db: NonNullable<PaperBindings['DB']>,
  workspaceId: string,
  d1UserId: string
) {
  return db
    .prepare('SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2')
    .bind(workspaceId, d1UserId)
    .first<{ role: string }>();
}

function isWorkspaceAdminRole(role: string): boolean {
  return role === 'owner' || role === 'admin';
}

function canInviteToWorkspace(callerRole: string, membersCanInvite: boolean): boolean {
  if (isWorkspaceAdminRole(callerRole)) return true;
  return membersCanInvite && callerRole === 'member';
}

app.post('/workspace/team-snapshot', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceTeamSnapshotBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Not a workspace member' }, 403);
  }
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO workspace_settings (workspace_id, members_can_invite, updated_at) VALUES (?1, 0, ?2)`
  )
    .bind(b.workspaceId, now)
    .run();
  const settings = await c.env.DB.prepare(
    'SELECT members_can_invite FROM workspace_settings WHERE workspace_id = ?1'
  )
    .bind(b.workspaceId)
    .first<{ members_can_invite: number }>();
  const members = await c.env.DB.prepare(
    `SELECT wm.user_id as userId, wm.role, u.email, u.name
     FROM workspace_members wm
     JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = ?1
     ORDER BY wm.created_at ASC`
  )
    .bind(b.workspaceId)
    .all<{ userId: string; role: string; email: string; name: string | null }>();
  const invites = await c.env.DB.prepare(
    `SELECT id, email, role, created_at as createdAt
     FROM workspace_invites
     WHERE workspace_id = ?1 AND accepted_at IS NULL AND (expires_at IS NULL OR expires_at > ?2)
     ORDER BY created_at DESC`
  )
    .bind(b.workspaceId, now)
    .all<{ id: string; email: string; role: string; createdAt: number }>();
  return c.json({
    currentUserId: map.d1_user_id,
    currentUserRole: mem.role,
    membersCanInvite: (settings?.members_can_invite ?? 0) === 1,
    members: (members.results ?? []).map((m) => ({
      userId: m.userId,
      role: m.role,
      email: m.email,
      name: m.name,
    })),
    pendingInvites: invites.results ?? [],
  });
});

const workspaceInviteBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  email: z.string().email(),
  role: z.enum(['admin', 'member', 'viewer']).optional().default('member'),
});

app.post('/workspace/invite-member', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceInviteBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const email = b.email.trim().toLowerCase();
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Not a workspace member' }, 403);
  }
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO workspace_settings (workspace_id, members_can_invite, updated_at) VALUES (?1, 0, ?2)`
  )
    .bind(b.workspaceId, now)
    .run();
  const settings = await c.env.DB.prepare(
    'SELECT members_can_invite FROM workspace_settings WHERE workspace_id = ?1'
  )
    .bind(b.workspaceId)
    .first<{ members_can_invite: number }>();
  const membersCanInvite = (settings?.members_can_invite ?? 0) === 1;
  if (!canInviteToWorkspace(mem.role, membersCanInvite)) {
    return c.json({ error: 'Not allowed to invite' }, 403);
  }
  if (!isWorkspaceAdminRole(mem.role) && b.role !== 'member') {
    return c.json({ error: 'Only admins can assign non-member roles' }, 403);
  }
  const target = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?1')
    .bind(email)
    .first<{ id: string }>();
  if (target) {
    const existing = await c.env.DB.prepare(
      'SELECT 1 as ok FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2'
    )
      .bind(b.workspaceId, target.id)
      .first<{ ok: number }>();
    if (existing) {
      return c.json({ ok: true, kind: 'already_member' as const });
    }
    const mid = crypto.randomUUID();
    const added = await c.env.DB.prepare(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(workspace_id, user_id) DO NOTHING`
    )
      .bind(mid, b.workspaceId, target.id, b.role, now)
      .run();
    if ((added.meta?.changes ?? 0) < 1) {
      return c.json({ ok: true, kind: 'already_member' as const });
    }
    return c.json({ ok: true, kind: 'added_existing_user' as const });
  }
  const dup = await c.env.DB.prepare(
    `SELECT id, expires_at FROM workspace_invites
     WHERE workspace_id = ?1 AND lower(email) = ?2 AND accepted_at IS NULL
     ORDER BY created_at DESC LIMIT 1`
  )
    .bind(b.workspaceId, email)
    .first<{ id: string; expires_at: number | null }>();
  if (dup && (dup.expires_at == null || dup.expires_at > now)) {
    return c.json({ ok: true, kind: 'invite_pending' as const });
  }
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  if (dup) {
    // Expired invite: re-issue it (new token + expiry, current role/inviter) and email it again.
    await c.env.DB.prepare(
      `UPDATE workspace_invites
       SET token = ?1, role = ?2, invited_by_user_id = ?3, created_at = ?4, expires_at = ?5
       WHERE id = ?6 AND accepted_at IS NULL`
    )
      .bind(token, b.role, map.d1_user_id, now, now + 30 * 86400, dup.id)
      .run();
  } else {
    const iid = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by_user_id, token, created_at, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
    )
      .bind(iid, b.workspaceId, email, b.role, map.d1_user_id, token, now, now + 30 * 86400)
      .run();
  }

  const ws = await c.env.DB.prepare('SELECT name FROM workspaces WHERE id = ?1')
    .bind(b.workspaceId)
    .first<{ name: string }>();
  const inviterRow = await c.env.DB.prepare('SELECT name, email FROM users WHERE id = ?1')
    .bind(map.d1_user_id)
    .first<{ name: string | null; email: string }>();
  const inviterName = inviterRow?.name?.trim() || inviterRow?.email || 'A teammate';
  const roleLabel =
    b.role === 'admin' ? 'an admin' : b.role === 'viewer' ? 'a viewer' : 'a member';
  const acceptUrl = workspaceInviteAcceptUrl(c.env, token);
  try {
    await sendWorkspaceInviteEmail(c.env, {
      to: email,
      workspaceName: ws?.name ?? 'Workspace',
      inviterName,
      acceptUrl,
      roleLabel,
    });
  } catch (err) {
    console.error('[workspace/invite-member] invite email failed', err);
  }

  return c.json({ ok: true, kind: 'invite_created' as const, token });
});

const inviteMetaBody = z.object({ token: z.string().min(16) });

app.post('/workspace/invite-meta', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = inviteMetaBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const now = Math.floor(Date.now() / 1000);
  const row = await c.env.DB.prepare(
    `SELECT wi.email, wi.workspace_id, wi.expires_at, w.name as workspaceName
     FROM workspace_invites wi
     JOIN workspaces w ON w.id = wi.workspace_id
     WHERE wi.token = ?1 AND wi.accepted_at IS NULL AND (wi.expires_at IS NULL OR wi.expires_at > ?2)`
  )
    .bind(p.data.token, now)
    .first<{ email: string; workspace_id: string; expires_at: number | null; workspaceName: string }>();
  if (!row) {
    return c.json({ error: 'Invalid or expired invite' }, 404);
  }
  return c.json({
    email: row.email,
    workspaceId: row.workspace_id,
    workspaceName: row.workspaceName,
    expiresAt: row.expires_at,
  });
});

const acceptInviteBody = z.object({
  webUserId: z.string().min(1),
  token: z.string().min(16),
});

app.post('/workspace/accept-invite', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = acceptInviteBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const userRow = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?1')
    .bind(map.d1_user_id)
    .first<{ email: string }>();
  if (!userRow) {
    return c.json({ error: 'User not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  const inv = await c.env.DB.prepare(
    `SELECT id, workspace_id, email, role FROM workspace_invites
     WHERE token = ?1 AND accepted_at IS NULL AND (expires_at IS NULL OR expires_at > ?2)`
  )
    .bind(b.token, now)
    .first<{ id: string; workspace_id: string; email: string; role: string }>();
  if (!inv) {
    return c.json({ error: 'Invalid or expired invite' }, 404);
  }
  if (userRow.email.trim().toLowerCase() !== inv.email.trim().toLowerCase()) {
    return c.json({ error: 'Sign in with the invited email address to accept.' }, 403);
  }
  /**
   * Insert-if-absent + mark accepted in one transaction. A concurrent accept (double click, two
   * tabs) or an existing membership hits the UNIQUE(workspace_id, user_id) no-op and still
   * succeeds as `alreadyMember` instead of a 500.
   */
  const [inserted] = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(workspace_id, user_id) DO NOTHING`
    ).bind(crypto.randomUUID(), inv.workspace_id, map.d1_user_id, inv.role, now),
    c.env.DB.prepare('UPDATE workspace_invites SET accepted_at = COALESCE(accepted_at, ?1) WHERE id = ?2').bind(
      now,
      inv.id
    ),
  ]);
  await syncParticipantSharesForWorkspaceMember(c.env.DB, {
    workspaceId: inv.workspace_id,
    memberUserId: map.d1_user_id,
    memberEmailLower: userRow.email.trim().toLowerCase(),
  });
  const alreadyMember = (inserted?.meta?.changes ?? 0) < 1;
  return c.json({ ok: true, workspaceId: inv.workspace_id, alreadyMember });
});

const revokeInviteBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  inviteId: z.string().min(1),
});

app.post('/workspace/revoke-invite', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = revokeInviteBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem || !isWorkspaceAdminRole(mem.role)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  await c.env.DB.prepare('DELETE FROM workspace_invites WHERE id = ?1 AND workspace_id = ?2')
    .bind(b.inviteId, b.workspaceId)
    .run();
  return c.json({ ok: true });
});

const removeMemberBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  targetUserId: z.string().min(1),
});

app.post('/workspace/remove-member', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = removeMemberBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const callerMem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!callerMem || !isWorkspaceAdminRole(callerMem.role)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (b.targetUserId === map.d1_user_id) {
    return c.json({ error: 'You cannot remove yourself this way.' }, 400);
  }
  const target = await c.env.DB.prepare(
    'SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2'
  )
    .bind(b.workspaceId, b.targetUserId)
    .first<{ role: string }>();
  if (!target) {
    return c.json({ error: 'Member not found' }, 404);
  }
  if (target.role === 'owner') {
    return c.json({ error: 'Cannot remove the workspace owner.' }, 403);
  }
  const targetUser = await c.env.DB.prepare('SELECT lower(trim(email)) AS em FROM users WHERE id = ?1')
    .bind(b.targetUserId)
    .first<{ em: string | null }>();
  /**
   * Teammate shares go with the membership. Shares backed by a participant invite for the removed
   * user's email stay: they were invited to that meeting directly (login re-grants them anyway).
   */
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(
      b.workspaceId,
      b.targetUserId
    ),
    c.env.DB.prepare(
      `DELETE FROM recording_shares
       WHERE workspace_id = ?1 AND shared_with_user_id = ?2
         AND NOT EXISTS (
           SELECT 1 FROM recording_participant_invites pi
           WHERE pi.recording_id = recording_shares.recording_id AND pi.email = ?3
         )`
    ).bind(b.workspaceId, b.targetUserId, targetUser?.em?.trim() ?? ''),
  ]);
  return c.json({ ok: true });
});

const updateMemberRoleBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  targetUserId: z.string().min(1),
  role: z.enum(['admin', 'member', 'viewer']),
});

app.post('/workspace/update-member-role', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = updateMemberRoleBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const callerMem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!callerMem || !isWorkspaceAdminRole(callerMem.role)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (b.targetUserId === map.d1_user_id) {
    return c.json({ error: 'You cannot change your own role here.' }, 400);
  }
  const target = await c.env.DB.prepare(
    'SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2'
  )
    .bind(b.workspaceId, b.targetUserId)
    .first<{ role: string }>();
  if (!target) {
    return c.json({ error: 'Member not found' }, 404);
  }
  if (target.role === 'owner') {
    return c.json({ error: 'Cannot change the workspace owner role.' }, 403);
  }
  await c.env.DB.prepare(
    'UPDATE workspace_members SET role = ?1 WHERE workspace_id = ?2 AND user_id = ?3'
  )
    .bind(b.role, b.workspaceId, b.targetUserId)
    .run();
  return c.json({ ok: true });
});

const workspaceSettingsUpdateBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  membersCanInvite: z.boolean(),
});

app.post('/workspace/update-settings', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceSettingsUpdateBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem || !isWorkspaceAdminRole(mem.role)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `INSERT INTO workspace_settings (workspace_id, members_can_invite, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT(workspace_id) DO UPDATE SET members_can_invite = excluded.members_can_invite, updated_at = excluded.updated_at`
  )
    .bind(b.workspaceId, b.membersCanInvite ? 1 : 0, now)
    .run();
  return c.json({ ok: true });
});

const userPrefsGetBody = z.object({
  webUserId: z.string().min(1),
});

app.post('/user/preferences-get', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = userPrefsGetBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const map = await d1UserForWeb(c.env.DB, p.data.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const row = await c.env.DB.prepare(
    'SELECT popup_ai_model_id, dashboard_chat_model_id, participant_emails_enabled, timezone, weekly_digest_enabled FROM user_preferences WHERE user_id = ?1'
  )
    .bind(map.d1_user_id)
    .first<{
      popup_ai_model_id: string | null;
      dashboard_chat_model_id: string | null;
      participant_emails_enabled: number | null;
      timezone: string | null;
      weekly_digest_enabled: number | null;
    }>();
  return c.json({
    popupAiModelId: row?.popup_ai_model_id ?? null,
    dashboardChatModelId: row?.dashboard_chat_model_id ?? null,
    participantEmailsEnabled: row?.participant_emails_enabled !== 0,
    /** IANA name captured from the browser; null = unknown (weekly digest is scheduled as UTC). */
    timezone: row?.timezone ?? null,
    weeklyDigestEnabled: row?.weekly_digest_enabled !== 0,
  });
});

const userPrefsSetBody = z.object({
  webUserId: z.string().min(1),
  popupAiModelId: z.string().max(256).nullable().optional(),
  dashboardChatModelId: z.string().max(128).nullable().optional(),
  participantEmailsEnabled: z.boolean().optional(),
  weeklyDigestEnabled: z.boolean().optional(),
  /** IANA timezone from the browser (`Intl`); validated + canonicalized below. */
  timezone: z.string().max(64).optional(),
}).refine(
  (b) =>
    b.popupAiModelId !== undefined ||
    b.dashboardChatModelId !== undefined ||
    b.participantEmailsEnabled !== undefined ||
    b.weeklyDigestEnabled !== undefined ||
    b.timezone !== undefined,
  {
    message: 'At least one preference field is required',
  }
);

app.post('/user/preferences-set', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = userPrefsSetBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  if (b.dashboardChatModelId != null) {
    const mid = typeof b.dashboardChatModelId === 'string' ? b.dashboardChatModelId.trim() : '';
    if (mid.length > 0 && !isAllowedDashboardChatModelId(mid)) {
      return c.json({ error: 'Invalid dashboardChatModelId' }, 400);
    }
  }
  let timezone: string | undefined;
  if (b.timezone !== undefined) {
    const tz = normalizeIanaTimeZone(b.timezone);
    if (!tz) {
      return c.json({ error: 'Invalid timezone' }, 400);
    }
    timezone = tz;
  }
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  const existing = await c.env.DB.prepare(
    'SELECT popup_ai_model_id, dashboard_chat_model_id, participant_emails_enabled, timezone, weekly_digest_enabled FROM user_preferences WHERE user_id = ?1'
  )
    .bind(map.d1_user_id)
    .first<{
      popup_ai_model_id: string | null;
      dashboard_chat_model_id: string | null;
      participant_emails_enabled: number | null;
      timezone: string | null;
      weekly_digest_enabled: number | null;
    }>();
  const popup = b.popupAiModelId !== undefined ? b.popupAiModelId : existing?.popup_ai_model_id ?? null;
  const dash =
    b.dashboardChatModelId !== undefined ? b.dashboardChatModelId : existing?.dashboard_chat_model_id ?? null;
  const participantEmailsFlag =
    b.participantEmailsEnabled !== undefined ? (b.participantEmailsEnabled ? 1 : 0) : (existing?.participant_emails_enabled ?? 1);
  const weeklyDigestFlag =
    b.weeklyDigestEnabled !== undefined ? (b.weeklyDigestEnabled ? 1 : 0) : (existing?.weekly_digest_enabled ?? 1);
  const tz = timezone ?? existing?.timezone ?? null;
  const unchanged =
    existing != null &&
    existing.popup_ai_model_id === popup &&
    existing.dashboard_chat_model_id === dash &&
    (existing.participant_emails_enabled ?? 1) === participantEmailsFlag &&
    (existing.weekly_digest_enabled ?? 1) === weeklyDigestFlag &&
    existing.timezone === tz;
  if (unchanged) {
    // e.g. the dashboard's timezone sync when the stored value already matches: no write.
    return c.json({ ok: true, timezone: tz });
  }
  await c.env.DB.prepare(
    `INSERT INTO user_preferences (user_id, popup_ai_model_id, dashboard_chat_model_id, participant_emails_enabled, timezone, weekly_digest_enabled, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(user_id) DO UPDATE SET
       popup_ai_model_id = excluded.popup_ai_model_id,
       dashboard_chat_model_id = excluded.dashboard_chat_model_id,
       participant_emails_enabled = excluded.participant_emails_enabled,
       timezone = excluded.timezone,
       weekly_digest_enabled = excluded.weekly_digest_enabled,
       updated_at = excluded.updated_at`
  )
    .bind(map.d1_user_id, popup, dash, participantEmailsFlag, tz, weeklyDigestFlag, now)
    .run();
  return c.json({ ok: true, timezone: tz });
});

const knowledgeListBody = workspaceTeamSnapshotBody;

app.post('/workspace/knowledge-list', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = knowledgeListBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const rows = await c.env.DB.prepare(
    `SELECT id, filename, content_type as contentType, size_bytes as sizeBytes, created_at as createdAt
     FROM knowledge_documents WHERE workspace_id = ?1 ORDER BY created_at DESC`
  )
    .bind(b.workspaceId)
    .all<{ id: string; filename: string; contentType: string; sizeBytes: number; createdAt: number }>();
  return c.json({ documents: rows.results ?? [] });
});

const knowledgeUploadBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  filename: z.string().min(1).max(512),
  contentType: z.string().min(1).max(256),
  dataBase64: z.string().min(1).max(25_000_000),
});

app.post('/workspace/knowledge-upload', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  if (!hasWritableR2Storage(c.env)) {
    return c.json({ error: 'R2 not configured' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = knowledgeUploadBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const billingBlock = await billingBlockForNewContent(c.env, b.workspaceId, 'upload');
  if (billingBlock) {
    return c.json(billingBlock, 402);
  }
  // Paper Cloud: document embeddings run on the workspace's own key.
  const keyBlock = await openRouterKeyBlockForNewContent(c.env, b.workspaceId, 'upload');
  if (keyBlock) {
    return c.json(keyBlock, 409);
  }
  const allowed =
    /^application\/pdf$/i.test(b.contentType) ||
    /^application\/vnd\.openxmlformats-officedocument\./i.test(b.contentType) ||
    /^application\/msword$/i.test(b.contentType) ||
    /^application\/vnd\.ms-excel$/i.test(b.contentType) ||
    /^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\./i.test(b.contentType) ||
    /^text\/plain$/i.test(b.contentType);
  if (!allowed) {
    return c.json({ error: 'Unsupported file type' }, 400);
  }
  let bytes: ArrayBuffer;
  try {
    const bin = atob(b.dataBase64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    bytes = u8.buffer;
  } catch {
    return c.json({ error: 'Invalid base64' }, 400);
  }
  const maxBytes = 12 * 1024 * 1024;
  if (bytes.byteLength > maxBytes) {
    return c.json({ error: 'File too large (max 12MB)' }, 400);
  }
  const docId = crypto.randomUUID();
  const safeName = b.filename.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 200);
  const r2Key = `knowledge/${b.workspaceId}/${docId}/${safeName}`;
  try {
    await putR2Object(c.env, r2Key, bytes, { contentType: b.contentType });
  } catch (e) {
    return c.json(
      { error: 'Upload failed', details: e instanceof Error ? e.message : String(e) },
      502
    );
  }
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `INSERT INTO knowledge_documents (id, workspace_id, uploaded_by_user_id, filename, content_type, r2_key, size_bytes, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
  )
    .bind(docId, b.workspaceId, map.d1_user_id, b.filename, b.contentType, r2Key, bytes.byteLength, now)
    .run();
  return c.json({ ok: true, id: docId });
});

function channelSlugBase(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || 'channel';
}

async function uniqueChannelSlug(
  db: NonNullable<PaperBindings['DB']>,
  workspaceId: string,
  base: string
): Promise<string> {
  let slug = base;
  let n = 0;
  for (;;) {
    const row = await db
      .prepare('SELECT 1 AS ok FROM workspace_channels WHERE workspace_id = ?1 AND slug = ?2')
      .bind(workspaceId, slug)
      .first<{ ok: number }>();
    if (!row) return slug;
    n += 1;
    slug = `${base}-${n}`;
  }
}

const workspaceChannelListBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
});

app.post('/workspace/channels-list', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceChannelListBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const nowList = Math.floor(Date.now() / 1000);
  try {
    await ensureDefaultGeneralChannel(c.env.DB, b.workspaceId, nowList, map.d1_user_id);
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg.includes('no such table')) {
      return c.json(
        { error: 'Channels schema missing. Run: cd apps/workers && npx wrangler d1 migrations apply DB --local' },
        503
      );
    }
    throw e;
  }
  const rows = await c.env.DB
    .prepare(
      `SELECT c.id, c.slug, c.name, c.created_at as createdAt
       FROM workspace_channels c
       INNER JOIN workspace_channel_members m ON m.channel_id = c.id AND m.user_id = ?2
       WHERE c.workspace_id = ?1
       ORDER BY c.name ASC`
    )
    .bind(b.workspaceId, map.d1_user_id)
    .all<{ id: string; slug: string; name: string; createdAt: number }>();
  return c.json({ channels: rows.results ?? [] });
});

const workspaceChannelCreateBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  name: z.string().min(1).max(80),
});

app.post('/workspace/channel-create', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceChannelCreateBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const now = Math.floor(Date.now() / 1000);
  const base = channelSlugBase(b.name);
  const slug = await uniqueChannelSlug(c.env.DB, b.workspaceId, base);
  const id = crypto.randomUUID();
  const mId = crypto.randomUUID();
  await c.env.DB
    .prepare(
      `INSERT INTO workspace_channels (id, workspace_id, slug, name, created_by_user_id, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
    )
    .bind(id, b.workspaceId, slug, b.name.trim(), map.d1_user_id, now, now)
    .run();
  await c.env.DB
    .prepare(
      `INSERT INTO workspace_channel_members (id, channel_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4)`
    )
    .bind(mId, id, map.d1_user_id, now)
    .run();
  return c.json({ channel: { id, slug, name: b.name.trim(), createdAt: now } });
});

const workspaceChannelGetBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  channelId: z.string().min(1),
});

app.post('/workspace/channel-get', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceChannelGetBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const inChannel = await c.env.DB
    .prepare(
      `SELECT 1 AS ok FROM workspace_channel_members WHERE channel_id = ?1 AND user_id = ?2`
    )
    .bind(b.channelId, map.d1_user_id)
    .first<{ ok: number }>();
  if (!inChannel) {
    return c.json({ error: 'Not found' }, 404);
  }
  const ch = await c.env.DB
    .prepare(
      `SELECT id, slug, name, created_at as createdAt
       FROM workspace_channels WHERE id = ?1 AND workspace_id = ?2`
    )
    .bind(b.channelId, b.workspaceId)
    .first<{ id: string; slug: string; name: string; createdAt: number }>();
  if (!ch) {
    return c.json({ error: 'Not found' }, 404);
  }
  const members = await c.env.DB
    .prepare(
      `SELECT u.id as userId, u.email, u.name
       FROM workspace_channel_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.channel_id = ?1
       ORDER BY u.email ASC`
    )
    .bind(b.channelId)
    .all<{ userId: string; email: string; name: string | null }>();
  return c.json({
    channel: ch,
    members: (members.results ?? []).map((m) => ({
      userId: m.userId,
      email: m.email,
      name: m.name,
    })),
  });
});

const workspaceChannelAddMemberBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  channelId: z.string().min(1),
  targetUserId: z.string().min(1),
});

app.post('/workspace/channel-add-member', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceChannelAddMemberBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const myRole = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!myRole) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const inWs = await c.env.DB
    .prepare(
      'SELECT 1 AS ok FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2 LIMIT 1'
    )
    .bind(b.workspaceId, b.targetUserId)
    .first<{ ok: number }>();
  if (!inWs) {
    return c.json({ error: 'Target is not a workspace member' }, 400);
  }
  const inCh = await c.env.DB
    .prepare('SELECT 1 FROM workspace_channels WHERE id = ?1 AND workspace_id = ?2')
    .bind(b.channelId, b.workspaceId)
    .first();
  if (!inCh) {
    return c.json({ error: 'Channel not found' }, 404);
  }
  const actorInCh = await c.env.DB
    .prepare(
      'SELECT 1 FROM workspace_channel_members WHERE channel_id = ?1 AND user_id = ?2'
    )
    .bind(b.channelId, map.d1_user_id)
    .first();
  if (!actorInCh) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const now = Math.floor(Date.now() / 1000);
  const rowId = crypto.randomUUID();
  try {
    await c.env.DB
      .prepare(
        `INSERT INTO workspace_channel_members (id, channel_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4)`
      )
      .bind(rowId, b.channelId, b.targetUserId, now)
      .run();
  } catch {
    return c.json({ ok: true, kind: 'already_member' as const });
  }

  const chRow = await c.env.DB
    .prepare('SELECT name, slug FROM workspace_channels WHERE id = ?1 AND workspace_id = ?2')
    .bind(b.channelId, b.workspaceId)
    .first<{ name: string; slug: string }>();
  const wsRow = await c.env.DB
    .prepare('SELECT name FROM workspaces WHERE id = ?1')
    .bind(b.workspaceId)
    .first<{ name: string }>();
  const targetRow = await c.env.DB
    .prepare('SELECT email FROM users WHERE id = ?1')
    .bind(b.targetUserId)
    .first<{ email: string }>();
  const inviterRow = await c.env.DB
    .prepare('SELECT name, email FROM users WHERE id = ?1')
    .bind(map.d1_user_id)
    .first<{ name: string | null; email: string }>();
  if (targetRow?.email) {
    const inviterName = inviterRow?.name?.trim() || inviterRow?.email || 'A teammate';
    const slug = chRow?.slug ?? 'channel';
    const chName = chRow?.name?.trim() ?? slug;
    const url = channelPageUrl(c.env, b.workspaceId, b.channelId);
    try {
      await sendChannelInviteEmail(c.env, {
        to: targetRow.email,
        workspaceName: wsRow?.name ?? 'Workspace',
        channelName: chName,
        channelSlug: slug,
        inviterName,
        channelUrl: url,
      });
    } catch (err) {
      console.error('[workspace/channel-add-member] channel invite email failed', err);
    }
  }

  return c.json({ ok: true, kind: 'added' as const });
});

const workspaceChannelUpdateBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  channelId: z.string().min(1),
  name: z.string().min(1).max(80),
});

app.post('/workspace/channel-update', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceChannelUpdateBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const inCh = await c.env.DB
    .prepare(
      'SELECT 1 AS ok FROM workspace_channel_members WHERE channel_id = ?1 AND user_id = ?2'
    )
    .bind(b.channelId, map.d1_user_id)
    .first<{ ok: number }>();
  if (!inCh) {
    return c.json({ error: 'Not found' }, 404);
  }
  const exists = await c.env.DB
    .prepare('SELECT 1 FROM workspace_channels WHERE id = ?1 AND workspace_id = ?2')
    .bind(b.channelId, b.workspaceId)
    .first();
  if (!exists) {
    return c.json({ error: 'Not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  const trimmed = b.name.trim();
  await c.env.DB
    .prepare(
      'UPDATE workspace_channels SET name = ?1, updated_at = ?2 WHERE id = ?3 AND workspace_id = ?4'
    )
    .bind(trimmed, now, b.channelId, b.workspaceId)
    .run();
  return c.json({ ok: true, channel: { id: b.channelId, name: trimmed } });
});

const workspaceChannelDeleteBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  channelId: z.string().min(1),
});

app.post('/workspace/channel-delete', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceChannelDeleteBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const wmem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!wmem || !isWorkspaceAdminRole(wmem.role)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const row = await c.env.DB
    .prepare('SELECT id FROM workspace_channels WHERE id = ?1 AND workspace_id = ?2')
    .bind(b.channelId, b.workspaceId)
    .first<{ id: string }>();
  if (!row) {
    return c.json({ error: 'Not found' }, 404);
  }
  await c.env.DB
    .prepare('DELETE FROM workspace_channels WHERE id = ?1 AND workspace_id = ?2')
    .bind(b.channelId, b.workspaceId)
    .run();
  return c.json({ ok: true });
});

const channelMessageListBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  channelId: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  /**
   * Older page: messages before the oldest one shown. Timestamps are whole seconds, so send that
   * message's id too (`beforeId`): pages are keyed on (created_at, id) and messages posted in the
   * same second as the boundary are not skipped. Without it, only `created_at < beforeCreatedAt`.
   */
  beforeCreatedAt: z.number().int().optional(),
  beforeId: z.string().min(1).max(128).optional(),
});

app.post('/workspace/channel-messages-list', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = channelMessageListBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const inChannel = await c.env.DB
    .prepare(
      'SELECT 1 AS ok FROM workspace_channel_members WHERE channel_id = ?1 AND user_id = ?2'
    )
    .bind(b.channelId, map.d1_user_id)
    .first<{ ok: number }>();
  if (!inChannel) {
    return c.json({ error: 'Not found' }, 404);
  }
  const inWs = await c.env.DB
    .prepare('SELECT 1 FROM workspace_channels WHERE id = ?1 AND workspace_id = ?2')
    .bind(b.channelId, b.workspaceId)
    .first();
  if (!inWs) {
    return c.json({ error: 'Not found' }, 404);
  }
  const limit = b.limit ?? 60;
  let rows: { results: Array<{ id: string; body: string; createdAt: number; email: string; name: string | null; userId: string }> } | null;
  try {
    if (b.beforeCreatedAt != null) {
      rows = await c.env.DB
        .prepare(
          `SELECT m.id, m.user_id as userId, m.body, m.created_at as createdAt, u.email, u.name
           FROM workspace_channel_messages m
           JOIN users u ON u.id = m.user_id
           WHERE m.channel_id = ?1 AND (m.created_at < ?2 OR (m.created_at = ?2 AND m.id < ?3))
           ORDER BY m.created_at DESC, m.id DESC
           LIMIT ?4`
        )
        // No `beforeId`: '' sorts before every id, so the tie branch matches nothing (old behavior).
        .bind(b.channelId, b.beforeCreatedAt, b.beforeId ?? '', limit)
        .all<{
          id: string;
          userId: string;
          body: string;
          createdAt: number;
          email: string;
          name: string | null;
        }>();
    } else {
      rows = await c.env.DB
        .prepare(
          `SELECT m.id, m.user_id as userId, m.body, m.created_at as createdAt, u.email, u.name
           FROM workspace_channel_messages m
           JOIN users u ON u.id = m.user_id
           WHERE m.channel_id = ?1
           ORDER BY m.created_at DESC, m.id DESC
           LIMIT ?2`
        )
        .bind(b.channelId, limit)
        .all<{
          id: string;
          userId: string;
          body: string;
          createdAt: number;
          email: string;
          name: string | null;
        }>();
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg.includes('no such table')) {
      return c.json(
        {
          error:
            'Run: cd apps/workers && npx wrangler d1 migrations apply DB --local',
        },
        503
      );
    }
    throw e;
  }
  const list = (rows?.results ?? []).slice().reverse();
  const hasMore = (rows?.results?.length ?? 0) === limit;
  return c.json({
    messages: list.map((m) => ({
      id: m.id,
      userId: m.userId,
      body: m.body,
      createdAt: m.createdAt,
      author: { email: m.email, name: m.name },
    })),
    hasMore,
  });
});

const channelMessagePostBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  channelId: z.string().min(1),
  body: z.string().min(1).max(8000),
});

app.post('/workspace/channel-message-post', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = channelMessagePostBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const text = b.body.replace(/\r\n/g, '\n').trim();
  if (!text) {
    return c.json({ error: 'Message is empty' }, 400);
  }
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const wmem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!wmem) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const inChannel = await c.env.DB
    .prepare(
      'SELECT 1 AS ok FROM workspace_channel_members WHERE channel_id = ?1 AND user_id = ?2'
    )
    .bind(b.channelId, map.d1_user_id)
    .first<{ ok: number }>();
  if (!inChannel) {
    return c.json({ error: 'Not found' }, 404);
  }
  const inWs = await c.env.DB
    .prepare('SELECT 1 FROM workspace_channels WHERE id = ?1 AND workspace_id = ?2')
    .bind(b.channelId, b.workspaceId)
    .first();
  if (!inWs) {
    return c.json({ error: 'Not found' }, 404);
  }
  const now = Math.floor(Date.now() / 1000);
  const id = crypto.randomUUID();
  const author = await c.env.DB
    .prepare('SELECT email, name FROM users WHERE id = ?1')
    .bind(map.d1_user_id)
    .first<{ email: string; name: string | null }>();
  try {
    await c.env.DB
      .prepare(
        `INSERT INTO workspace_channel_messages (id, channel_id, user_id, body, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`
      )
      .bind(id, b.channelId, map.d1_user_id, text, now)
      .run();
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg.includes('no such table')) {
      return c.json(
        {
          error:
            'Run: cd apps/workers && npx wrangler d1 migrations apply DB --local',
        },
        503
      );
    }
    throw e;
  }
  return c.json({
    message: {
      id,
      userId: map.d1_user_id,
      body: text,
      createdAt: now,
      author: { email: author?.email ?? '', name: author?.name ?? null },
    },
  });
});

const workspaceCalendarBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
});

app.post('/workspace/google-calendar-get', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceCalendarBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  if (!mem) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  let row: { connected: number; updatedAt: number } | null;
  try {
    row = await c.env.DB
      .prepare('SELECT connected, updated_at as updatedAt FROM workspace_google_calendar WHERE workspace_id = ?1')
      .bind(b.workspaceId)
      .first<{ connected: number; updatedAt: number }>();
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg.includes('no such table')) {
      return c.json(
        {
          error:
            'Schema missing. Run: cd apps/workers && npx wrangler d1 migrations apply DB --local',
        },
        503
      );
    }
    throw e;
  }
  return c.json({ connected: (row?.connected ?? 0) === 1 });
});

const workspaceCalendarSetBody = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  connected: z.boolean(),
});

app.post('/workspace/google-calendar-set', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = workspaceCalendarSetBody.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const map = await d1UserForWeb(c.env.DB, b.webUserId);
  if (!map) {
    return c.json({ error: 'User not linked' }, 404);
  }
  const mem = await workspaceRole(c.env.DB, b.workspaceId, map.d1_user_id);
  /** Workspace-wide integration toggle: owners/admins only (like other workspace settings). */
  if (!mem || !isWorkspaceAdminRole(mem.role)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const now = Math.floor(Date.now() / 1000);
  try {
    await c.env.DB
      .prepare(
        `INSERT INTO workspace_google_calendar (workspace_id, connected, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(workspace_id) DO UPDATE SET connected = ?2, updated_at = ?3`
      )
      .bind(b.workspaceId, b.connected ? 1 : 0, now)
      .run();
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg.includes('no such table')) {
      return c.json(
        {
          error:
            'Schema missing. Run: cd apps/workers && npx wrangler d1 migrations apply DB --local',
        },
        503
      );
    }
    throw e;
  }
  return c.json({ ok: true, connected: b.connected });
});

export { app as internalRoutes };
