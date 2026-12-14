import { Hono } from 'hono';
import {
  agentFollowUpSuggestionsBodySchema,
  agentAppendMessageBodySchema,
  agentContinueBodySchema,
  agentCreateThreadBodySchema,
  agentSeedBranchBodySchema,
  agentListThreadsQuerySchema,
  agentPatchThreadBodySchema,
  agentThreadIdQuerySchema,
  agentUploadAttachmentBodySchema,
  type AgentWirePayload,
  type AgentAttachmentRef,
  type AgentClientContext,
} from '@paper/shared';
import { requireInternal } from '../middleware/internal-auth';
import type { PaperBindings } from '../types';
import {
  FOLLOW_UP_SUGGESTIONS_COUNT,
  generateFollowUpSuggestionsLlm,
} from '../agent/generate-follow-up-suggestions';
import {
  bumpContinuationRevision,
  createAgentThread,
  deleteAgentThreadForOwner,
  getThreadRow,
  insertAssistantJson,
  insertStreamEvent,
  insertUserMessage,
  loadBranchChildThreadsByAnchor,
  loadUiChatTurns,
  maxCommittedStreamSeq,
  renameAgentThreadForOwner,
} from '../agent/store';
import { sseHeaders } from '../agent/stream/sse';
import { runAgentTurnLoop } from '../agent/loop/runTurnLoop';
import type { AgentExecutionContext } from '../agent/context';
import { resolveOpenRouterChatModel } from '../agent/chat-model';
import { fetchStreamEventsSince } from '../agent/recovery/replay';
import { AGENT_ATTACHMENT_MAX_BYTES, isAllowedAgentAttachment, mimeBase } from '../agent/attachment-allowlist';
import { putR2Object, hasWritableR2Storage } from '../lib/r2-put';
import { checkRecordingAttachable } from '../agent/thread-recordings';
import {
  isOpenRouterKeyRejectedError,
  openRouterKeyFailureStatus,
  resolveOpenRouterKey,
} from '../lib/workspace-ai-key';

const app = new Hono<{ Bindings: PaperBindings }>();

async function resolveWebUser(
  db: D1Database,
  webUserId: string
): Promise<{ ok: true; d1UserId: string } | { ok: false; msg: string }> {
  const mapped = await db
    .prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(webUserId)
    .first<{ d1_user_id: string }>();
  return mapped ? { ok: true, d1UserId: mapped.d1_user_id } : { ok: false, msg: 'Unknown web user' };
}

async function resolveWebUserWorkspace(
  db: D1Database,
  webUserId: string,
  workspaceId: string
): Promise<{ ok: true; d1UserId: string } | { ok: false; msg: string }> {
  const mapped = await resolveWebUser(db, webUserId);
  if (!mapped.ok) {
    return mapped;
  }
  const mem = await db
    .prepare('SELECT 1 AS ok FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2 LIMIT 1')
    .bind(workspaceId, mapped.d1UserId)
    .first<{ ok: number }>();
  if (!mem) {
    return { ok: false, msg: 'Not a workspace member' };
  }
  return { ok: true, d1UserId: mapped.d1UserId };
}

function sseJsonLine(threadId: string, seq: number, event: AgentWirePayload): string {
  return `data: ${JSON.stringify({ seq, threadId, event })}\n\n`;
}

function decodeStdBase64ToUint8(raw: string): Uint8Array | null {
  try {
    const trimmed = raw.replace(/\s+/g, '');
    const binary = atob(trimmed);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function safeAgentUploadFileName(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop()?.trim() ?? '';
  const cleaned = base.replace(/[^a-zA-Z0-9_.\- ()%#]+/g, '_').trim().slice(0, 220);
  return cleaned || 'file';
}

/** LLM-authored follow-up chips for the dashboard (no tools; JSON only). */
app.post('/follow-up-suggestions', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = agentFollowUpSuggestionsBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const resolved = await resolveWebUserWorkspace(c.env.DB, b.webUserId, b.workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  // The thread's workspace pays (its own OpenRouter key when it has one).
  const key = await resolveOpenRouterKey(c.env, b.workspaceId);
  if (!key.ok) {
    return c.json({ error: key.message, code: key.code }, openRouterKeyFailureStatus(key));
  }

  let questions: string[] | undefined;
  try {
    questions = await generateFollowUpSuggestionsLlm({
      env: c.env,
      credential: key.credential,
      lastUserMessage: b.lastUserMessage,
      lastAssistantMessage: b.lastAssistantMessage,
    });
  } catch (e) {
    if (isOpenRouterKeyRejectedError(e)) {
      return c.json({ questions: [], count: 0, error: e.message, code: e.code }, 402);
    }
    throw e;
  }
  return c.json({
    questions: questions ?? [],
    count: Math.min(FOLLOW_UP_SUGGESTIONS_COUNT, questions?.length ?? 0),
  });
});

app.post('/attachments', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = agentUploadAttachmentBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const resolved = await resolveWebUserWorkspace(c.env.DB, b.webUserId, b.workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  if (!hasWritableR2Storage(c.env)) {
    return c.json({ error: 'Object storage is not configured' }, 503);
  }

  const uploaded = decodeStdBase64ToUint8(b.dataBase64);
  if (!uploaded || uploaded.byteLength === 0) {
    return c.json({ error: 'Invalid base64 payload' }, 400);
  }
  if (uploaded.byteLength > AGENT_ATTACHMENT_MAX_BYTES) {
    return c.json({ error: 'File too large', maxBytes: AGENT_ATTACHMENT_MAX_BYTES }, 413);
  }
  if (!isAllowedAgentAttachment(b.contentType, b.fileName)) {
    return c.json({ error: 'File type not allowed' }, 400);
  }

  const id = crypto.randomUUID();
  const segment = safeAgentUploadFileName(b.fileName);
  const objectKey = `agent-attachments/${b.workspaceId}/${id}/${segment}`;
  const mimeNormalized = mimeBase(b.contentType);
  try {
    await putR2Object(c.env, objectKey, uploaded, { contentType: mimeNormalized });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: `Upload failed: ${msg.slice(0, 480)}` }, 502);
  }

  return c.json({
    objectKey,
    mimeType: mimeNormalized,
    fileName: b.fileName,
  });
});

app.post('/threads', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = agentCreateThreadBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const resolved = await resolveWebUserWorkspace(c.env.DB, b.webUserId, b.workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  const now = Math.floor(Date.now() / 1000);
  const id = await createAgentThread(c.env.DB, b.workspaceId, resolved.d1UserId, b.title ?? null, null, now);
  const row = await getThreadRow(c.env.DB, id, b.workspaceId, resolved.d1UserId);
  return c.json({
    threadId: id,
    continuation_revision: row?.continuation_revision ?? 0,
    status: row?.status ?? 'idle',
    created_at: row?.created_at ?? now,
  });
});

/**
 * The user's own top-level threads, newest first, each with the `workspaceId` it lives in. Without
 * `workspaceId` this spans every workspace the user is still a member of; with it, just that one.
 */
app.get('/threads', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const p = agentListThreadsQuerySchema.safeParse({
    webUserId: c.req.query('webUserId'),
    workspaceId: c.req.query('workspaceId') || undefined,
    limit: c.req.query('limit'),
  });
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const resolved = b.workspaceId
    ? await resolveWebUserWorkspace(c.env.DB, b.webUserId, b.workspaceId)
    : await resolveWebUser(c.env.DB, b.webUserId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  const lim = b.limit ?? 50;
  /** Threads in a workspace the user has left stay hidden: every thread route checks membership. */
  const rows = await c.env.DB
    .prepare(
      `SELECT t.id, t.workspace_id AS workspaceId, t.title, t.status, t.continuation_revision,
              t.created_at, t.updated_at
       FROM agent_threads t
       WHERE t.created_by_user_id = ?1 AND t.parent_thread_id IS NULL
         AND (?2 IS NULL OR t.workspace_id = ?2)
         AND EXISTS (
           SELECT 1 FROM workspace_members m WHERE m.workspace_id = t.workspace_id AND m.user_id = ?1
         )
       ORDER BY t.updated_at DESC
       LIMIT ?3`
    )
    .bind(resolved.d1UserId, b.workspaceId ?? null, lim)
    .all<{
      id: string;
      workspaceId: string;
      title: string | null;
      status: string;
      continuation_revision: number;
      created_at: number;
      updated_at: number;
    }>();
  return c.json({ threads: rows.results ?? [] });
});

function unixSecondsFromClientClock(ts: number | undefined, fallbackSec: number): number {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return fallbackSec;
  if (ts > 100_000_000_000) return Math.floor(ts / 1000);
  return Math.floor(ts);
}

/** Create thread + persist inherited dashboard transcript after branch (no LLM). */
app.post('/threads/seed-branch', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = agentSeedBranchBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const resolved = await resolveWebUserWorkspace(c.env.DB, b.webUserId, b.workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }

  const parentTid = b.parentThreadId?.trim();
  const anchorMid = b.branchAnchorMessageId?.trim();
  if (parentTid && anchorMid) {
    const parentRow = await getThreadRow(c.env.DB, parentTid, b.workspaceId, resolved.d1UserId);
    if (!parentRow) {
      return c.json({ error: 'Parent thread not found' }, 404);
    }
    const anchor = await c.env.DB
      .prepare(`SELECT thread_id, role FROM agent_messages WHERE id = ?1`)
      .bind(anchorMid)
      .first<{ thread_id: string; role: string }>();
    if (!anchor || anchor.thread_id !== parentTid || anchor.role !== 'assistant') {
      return c.json({ error: 'Invalid branch anchor message' }, 400);
    }
  }

  const nowBase = Math.floor(Date.now() / 1000);
  let threadId: string;
  try {
    threadId = await createAgentThread(c.env.DB, b.workspaceId, resolved.d1UserId, null, null, nowBase);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg.slice(0, 480) }, 500);
  }

  try {
    let i = 0;
    for (const t of b.turns) {
      const fallbackSec = nowBase + i;
      const ts = unixSecondsFromClientClock(t.createdAt, fallbackSec);
      if (t.role === 'user') {
        const recordingIds =
          t.recordings?.map((r) => r.id.trim()).filter((id) => id.length > 0) ?? [];
        for (const rid of recordingIds) {
          const attach = await checkRecordingAttachable(c.env.DB, b.workspaceId, resolved.d1UserId, rid);
          if (!attach.ok) throw new Error(attach.error);
        }
        await insertUserMessage(
          c.env.DB,
          threadId,
          {
            text: t.text,
            ...(recordingIds.length ? { recordingIds } : {}),
          },
          undefined,
          ts
        );
      } else {
        await insertAssistantJson(c.env.DB, threadId, { text: t.text }, ts);
      }
      i += 1;
    }
    if (parentTid && anchorMid) {
      await c.env.DB
        .prepare(
          `INSERT INTO agent_branch_roots (child_thread_id, parent_thread_id, branch_anchor_message_id, created_at)
           VALUES (?1, ?2, ?3, ?4)`
        )
        .bind(threadId, parentTid, anchorMid, nowBase)
        .run();
    }
  } catch (err) {
    await deleteAgentThreadForOwner(c.env.DB, threadId, b.workspaceId, resolved.d1UserId);
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg.slice(0, 480) }, 400);
  }

  return c.json({ threadId, inheritedTurnCount: b.turns.length });
});

/**
 * A `running` thread whose `updated_at` is older than this is considered stale and re-claimable.
 * Live runs refresh `updated_at` every {@link AGENT_RUN_HEARTBEAT_MS}, so a run whose Worker was
 * cancelled (client gone > 30 s, isolate evicted) frees the thread within ~90 s instead of 10 min.
 */
const AGENT_RUN_STALE_AFTER_SEC = 90;
const AGENT_RUN_HEARTBEAT_MS = 15_000;
/** Hard wall-clock cap for one background run; on expiry the run is aborted and marked interrupted. */
const AGENT_RUN_MAX_MS = 540_000;

/**
 * Atomically flip the thread to `running` unless another (non-stale) run already holds it.
 * Returns `'stale'` when it took over a dead run's claim, false when the thread is already running.
 */
async function claimThreadForRun(db: D1Database, threadId: string, now: number): Promise<false | 'fresh' | 'stale'> {
  const fresh = await db
    .prepare(
      `UPDATE agent_threads SET status = 'running', last_error = NULL, updated_at = ?1
       WHERE id = ?2 AND status != 'running'`
    )
    .bind(now, threadId)
    .run();
  if ((fresh.meta?.changes ?? 0) > 0) return 'fresh';
  const stale = await db
    .prepare(
      `UPDATE agent_threads SET status = 'running', last_error = NULL, updated_at = ?1
       WHERE id = ?2 AND status = 'running' AND updated_at < ?3`
    )
    .bind(now, threadId, now - AGENT_RUN_STALE_AFTER_SEC)
    .run();
  return (stale.meta?.changes ?? 0) > 0 ? 'stale' : false;
}

async function pipeAgentTurnToSse(
  c: {
    env: PaperBindings;
    json: (o: unknown, s?: number) => Response;
    executionCtx?: { waitUntil?: (p: Promise<unknown>) => void };
  },
  params: {
    workspaceId: string;
    threadId: string;
    d1UserId: string;
    userMessage?: {
      text: string;
      clientMessageId?: string;
      attachments?: AgentAttachmentRef[];
      recordingIds?: string[];
    };
    skipUserInsert?: boolean;
    clientContext?: AgentClientContext;
    /** Runs after the thread is successfully claimed, before the background run starts. */
    afterClaim?: () => Promise<void>;
  }
): Promise<Response> {
  /**
   * The thread's workspace pays for the whole run (its own OpenRouter key when it has one). A key
   * on file that cannot be decrypted fails here: never fall back to the platform key.
   */
  const key = await resolveOpenRouterKey(c.env, params.workspaceId);
  if (!key.ok) {
    // 409 (workspace key required or unreadable) reaches the user through the web proxy; 503 =
    // platform key missing. `code` tells the client this is not "thread already running" (also 409).
    return c.json({ error: key.message, code: key.code }, openRouterKeyFailureStatus(key));
  }
  const db = c.env.DB!;

  /**
   * Preamble queries are independent: fetch the thread row and the user's chat-model preference
   * in parallel so the OpenRouter call can start ~1× round-trip earlier than the serial version.
   */
  const [row, prefRow] = await Promise.all([
    getThreadRow(db, params.threadId, params.workspaceId, params.d1UserId),
    db
      .prepare('SELECT dashboard_chat_model_id FROM user_preferences WHERE user_id = ?1')
      .bind(params.d1UserId)
      .first<{ dashboard_chat_model_id: string | null }>(),
  ]);
  if (!row) {
    return c.json({ error: 'Thread not found' }, 404);
  }

  const claimed = await claimThreadForRun(db, params.threadId, Math.floor(Date.now() / 1000));
  if (!claimed) {
    return c.json({ error: 'Thread is already running' }, 409);
  }
  if (claimed === 'stale') {
    // We took over a stale claim: close the dead run in the replay log so readers stop waiting on it.
    try {
      const seq = (await maxCommittedStreamSeq(db, params.threadId)) + 1;
      await insertStreamEvent(
        db,
        params.threadId,
        seq,
        { kind: 'interrupted', recoverable: true, reason: 'stale_run_reclaimed' },
        Math.floor(Date.now() / 1000)
      );
    } catch (err) {
      console.warn('[agent-run] could not persist interrupted event for stale run', err);
    }
  }

  let continuationRevision = row.continuation_revision;
  if (params.afterClaim) {
    try {
      await params.afterClaim();
      const fresh = await getThreadRow(db, params.threadId, params.workspaceId, params.d1UserId);
      if (fresh) continuationRevision = fresh.continuation_revision;
    } catch (err) {
      await releaseClaim(db, params.threadId, err);
      throw err;
    }
  }

  const openRouterChatModel = resolveOpenRouterChatModel(c.env, prefRow?.dashboard_chat_model_id);

  /**
   * `executionCtx.waitUntil` is bound here so the run (and background work inside the turn loop:
   * chat-title generation, post-close persistence) survives after the response body is closed.
   * Hono's `c.executionCtx` getter throws when unavailable (e.g. tests), so read it defensively.
   */
  let waitUntil: ((p: Promise<unknown>) => void) | undefined;
  try {
    const ec = c.executionCtx;
    waitUntil = typeof ec?.waitUntil === 'function' ? ec.waitUntil.bind(ec) : undefined;
  } catch {
    waitUntil = undefined;
  }

  const abort = new AbortController();
  const ctx: AgentExecutionContext = {
    env: c.env,
    db,
    workspaceId: params.workspaceId,
    d1UserId: params.d1UserId,
    threadId: params.threadId,
    signal: abort.signal,
    depth: 0,
    parentThreadId: row.parent_thread_id,
    continuationRevision,
    openRouterChatModel,
    openRouterKey: key.credential,
    clientContext: params.clientContext,
    waitUntil,
  };

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();

  const runPromise = (async () => {
    const deadline = setTimeout(() => abort.abort(new Error('run_timeout')), AGENT_RUN_MAX_MS);
    /** Keep the claim fresh while this run is alive (see AGENT_RUN_STALE_AFTER_SEC). */
    const claimHeartbeat = setInterval(() => {
      db.prepare(`UPDATE agent_threads SET updated_at = ?1 WHERE id = ?2 AND status = 'running'`)
        .bind(Math.floor(Date.now() / 1000), params.threadId)
        .run()
        .catch((err: unknown) => {
          console.warn('[agent-run] claim heartbeat failed', err);
        });
    }, AGENT_RUN_HEARTBEAT_MS);
    try {
      await runAgentTurnLoop({
        ctx,
        sseWriter: writer,
        userMessageToAppend: params.skipUserInsert ? undefined : params.userMessage,
      });
    } catch (err) {
      console.error('[agent-run] turn loop threw', err);
    } finally {
      clearTimeout(deadline);
      clearInterval(claimHeartbeat);
      /** Guarantee a terminal status on every exit path (incl. early returns / throws). */
      await releaseClaim(db, params.threadId, abort.signal.aborted ? 'aborted' : 'run_ended_unexpectedly');
      try {
        await writer.close();
      } catch {
        /* noop */
      }
    }
  })();
  if (waitUntil) {
    waitUntil(runPromise);
  }

  return new Response(readable, { headers: sseHeaders() });
}

/** If the thread is still `running`, mark it `interrupted` (best effort; never throws). */
async function releaseClaim(db: D1Database, threadId: string, reason: unknown): Promise<void> {
  const msg = (reason instanceof Error ? reason.message : String(reason)).slice(0, 900);
  try {
    await db
      .prepare(
        `UPDATE agent_threads SET status = 'interrupted', last_error = ?1, updated_at = ?2
         WHERE id = ?3 AND status = 'running'`
      )
      .bind(msg, Math.floor(Date.now() / 1000), threadId)
      .run();
  } catch (err) {
    console.error('[agent-run] release claim failed', err);
  }
}

/** Append user message and stream OpenRouter SSE (persist-before-send). */
app.post('/threads/:tid/messages', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const threadId = c.req.param('tid');
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = agentAppendMessageBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const resolved = await resolveWebUserWorkspace(c.env.DB, b.webUserId, b.workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  if (b.attachments?.length) {
    const prefix = `agent-attachments/${b.workspaceId}/`;
    for (const att of b.attachments) {
      const key = att.objectKey.trim();
      if (!key.startsWith(prefix)) {
        return c.json({ error: 'Invalid attachment reference' }, 400);
      }
    }
  }
  /**
   * A recording from the thread's workspace, or (narrowly) one shared with the viewer from a
   * workspace they aren't in, attached to a thread in their own workspace. See `decideRecordingAttach`.
   */
  for (const rid of b.recordingIds ?? []) {
    const attach = await checkRecordingAttachable(c.env.DB, b.workspaceId, resolved.d1UserId, rid.trim());
    if (!attach.ok) return c.json({ error: attach.error }, attach.status);
  }
  return pipeAgentTurnToSse(c, {
    workspaceId: b.workspaceId,
    threadId,
    d1UserId: resolved.d1UserId,
    userMessage: {
      text: b.text,
      clientMessageId: b.clientMessageId,
      ...(b.attachments?.length ? { attachments: b.attachments } : {}),
      ...(b.recordingIds?.length ? { recordingIds: b.recordingIds.map((x) => x.trim()) } : {}),
    },
    ...(b.clientContext ? { clientContext: b.clientContext } : {}),
  });
});

/**
 * Persisted user + assistant turns for dashboard transcript replay, plus the thread's run `status`
 * (`running` while an answer is still being generated) so the dashboard can poll an open thread.
 */
app.get('/threads/:tid/messages', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const threadId = c.req.param('tid');
  const webUserId = c.req.query('webUserId');
  const workspaceId = c.req.query('workspaceId');
  if (!webUserId || !workspaceId) {
    return c.json({ error: 'webUserId and workspaceId required' }, 400);
  }
  const resolved = await resolveWebUserWorkspace(c.env.DB, webUserId, workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  const row = await getThreadRow(c.env.DB, threadId, workspaceId, resolved.d1UserId);
  if (!row) {
    return c.json({ error: 'Thread not found' }, 404);
  }
  const turns = await loadUiChatTurns(c.env.DB, threadId, resolved.d1UserId);
  const byAnchor = await loadBranchChildThreadsByAnchor(c.env.DB, threadId);
  const messages = turns.map((t) => {
    const ids = t.role === 'assistant' ? byAnchor.get(t.id) : undefined;
    return ids?.length ? { ...t, branchedIntoThreadIds: ids } : t;
  });
  return c.json({ messages, status: row.status });
});

app.patch('/threads/:tid', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const threadId = c.req.param('tid');
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = agentPatchThreadBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const b = p.data;
  const resolved = await resolveWebUserWorkspace(c.env.DB, b.webUserId, b.workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  const now = Math.floor(Date.now() / 1000);
  const ok = await renameAgentThreadForOwner(
    c.env.DB,
    threadId,
    b.workspaceId,
    resolved.d1UserId,
    b.title,
    now
  );
  if (!ok) {
    return c.json({ error: 'Thread not found' }, 404);
  }
  return c.json({ ok: true });
});

app.delete('/threads/:tid', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const threadId = c.req.param('tid');
  const qp = agentThreadIdQuerySchema.safeParse({
    webUserId: c.req.query('webUserId'),
    workspaceId: c.req.query('workspaceId'),
  });
  if (!qp.success) {
    return c.json({ error: qp.error.flatten() }, 400);
  }
  const b = qp.data;
  const resolved = await resolveWebUserWorkspace(c.env.DB, b.webUserId, b.workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  const ok = await deleteAgentThreadForOwner(c.env.DB, threadId, b.workspaceId, resolved.d1UserId);
  if (!ok) {
    return c.json({ error: 'Thread not found' }, 404);
  }
  return c.json({ ok: true });
});

app.post('/threads/:tid/continue', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const threadId = c.req.param('tid');
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const p = agentContinueBodySchema.safeParse(raw);
  if (!p.success) {
    return c.json({ error: p.error.flatten() }, 400);
  }
  const body = p.data;
  const resolved = await resolveWebUserWorkspace(c.env.DB, body.webUserId, body.workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  const row = await getThreadRow(c.env.DB, threadId, body.workspaceId, resolved.d1UserId);
  if (!row) {
    return c.json({ error: 'Thread not found' }, 404);
  }
  if (
    body.continuationRevision != null &&
    body.continuationRevision !== row.continuation_revision
  ) {
    return c.json(
      { error: 'stale_continuation_revision', expected: row.continuation_revision },
      409
    );
  }
  const db = c.env.DB;
  return pipeAgentTurnToSse(c, {
    workspaceId: body.workspaceId,
    threadId,
    d1UserId: resolved.d1UserId,
    skipUserInsert: true,
    afterClaim: async () => {
      await bumpContinuationRevision(db, threadId, Math.floor(Date.now() / 1000));
    },
  });
});

/** Replay persisted stream events (same envelope as live SSE). */
app.get('/threads/:tid/stream', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const threadId = c.req.param('tid');
  const webUserId = c.req.query('webUserId');
  const workspaceId = c.req.query('workspaceId');
  if (!webUserId || !workspaceId) {
    return c.json({ error: 'webUserId and workspaceId required' }, 400);
  }
  const resolved = await resolveWebUserWorkspace(c.env.DB, webUserId, workspaceId);
  if (!resolved.ok) {
    return c.json({ error: resolved.msg }, 403);
  }
  const row = await getThreadRow(c.env.DB, threadId, workspaceId, resolved.d1UserId);
  if (!row) {
    return c.json({ error: 'Thread not found' }, 404);
  }
  const leid = c.req.header('Last-Event-ID') ?? c.req.header('last-event-id');
  const qAfter = c.req.query('afterSeq');
  let afterSeq = 0;
  if (leid != null && leid !== '') {
    const n = Number(leid);
    if (Number.isFinite(n)) afterSeq = Math.max(0, Math.floor(n));
  } else if (qAfter != null && qAfter !== '') {
    const n = Number(qAfter);
    if (Number.isFinite(n)) afterSeq = Math.max(0, Math.floor(n));
  }

  const events = await fetchStreamEventsSince(c.env.DB, threadId, afterSeq);
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events) {
        controller.enqueue(enc.encode(sseJsonLine(threadId, e.seq, e.payload)));
      }
      controller.close();
    },
  });
  return new Response(body, { headers: sseHeaders() });
});

export { app as agentInternalRoutes };
