import type { AgentAttachmentRef, AgentWirePayload } from '@paper/shared';
import { viewerCanAccessWorkspaceRecording } from '../lib/recording-access';
import {
  HISTORY_ROW_LIMIT,
  LATEST_HISTORY_ROWS_SQL,
  dropLeadingRowsUntilUser,
  parseContentJson,
  repairToolCallPairs,
} from './history-repair';

export type AgentUserMessagePersist = {
  text: string;
  attachments?: AgentAttachmentRef[];
  /** Paper recording ids (same workspace); hydrated into model context server-side. */
  recordingIds?: string[];
};

export async function nextMessageSortKey(db: D1Database, threadId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COALESCE(MAX(sort_key), -1) + 1 AS n FROM agent_messages WHERE thread_id = ?1')
    .bind(threadId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function insertStreamEvent(
  db: D1Database,
  threadId: string,
  seq: number,
  payload: AgentWirePayload,
  now: number
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO agent_stream_events (thread_id, seq, payload_json, created_at)
       VALUES (?1, ?2, ?3, ?4)`
    )
    .bind(threadId, seq, JSON.stringify(payload), now)
    .run();
}

export async function insertUserMessage(
  db: D1Database,
  threadId: string,
  body: AgentUserMessagePersist,
  clientMessageId: string | undefined,
  now: number
): Promise<{ id: string; sortKey: number; duplicate: boolean }> {
  if (clientMessageId) {
    const dup = await db
      .prepare(`SELECT id, sort_key FROM agent_messages WHERE thread_id = ?1 AND client_message_id = ?2`)
      .bind(threadId, clientMessageId)
      .first<{ id: string; sort_key: number }>();
    if (dup) {
      return { id: dup.id, sortKey: dup.sort_key, duplicate: true };
    }
  }
  const sortKey = await nextMessageSortKey(db, threadId);
  const id = crypto.randomUUID();
  const content: Record<string, unknown> = { text: body.text };
  if (Array.isArray(body.attachments) && body.attachments.length > 0) {
    content.attachments = body.attachments;
  }
  if (Array.isArray(body.recordingIds) && body.recordingIds.length > 0) {
    content.recordingIds = body.recordingIds;
  }
  await db
    .prepare(
      `INSERT INTO agent_messages (id, thread_id, role, content_json, sort_key, client_message_id, created_at)
       VALUES (?1, ?2, 'user', ?3, ?4, ?5, ?6)`
    )
    .bind(id, threadId, JSON.stringify(content), sortKey, clientMessageId ?? null, now)
    .run();
  return { id, sortKey, duplicate: false };
}

export async function insertAssistantJson(
  db: D1Database,
  threadId: string,
  content: Record<string, unknown>,
  now: number
): Promise<{ id: string; sortKey: number }> {
  const sortKey = await nextMessageSortKey(db, threadId);
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO agent_messages (id, thread_id, role, content_json, sort_key, client_message_id, created_at)
       VALUES (?1, ?2, 'assistant', ?3, ?4, NULL, ?5)`
    )
    .bind(id, threadId, JSON.stringify(content), sortKey, now)
    .run();
  return { id, sortKey };
}

export async function insertToolJson(
  db: D1Database,
  threadId: string,
  toolCallId: string,
  resultText: string,
  now: number
): Promise<void> {
  const sortKey = await nextMessageSortKey(db, threadId);
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO agent_messages (id, thread_id, role, content_json, sort_key, client_message_id, created_at)
       VALUES (?1, ?2, 'tool', ?3, ?4, NULL, ?5)`
    )
    .bind(id, threadId, JSON.stringify({ tool_call_id: toolCallId, content: resultText }), sortKey, now)
    .run();
}

export type UiRecordingRef = { id: string; title: string };
export type UiChatTurn = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  recordings?: UiRecordingRef[];
  /** Populated on parent-thread transcript API when branches exist. */
  branchedIntoThreadIds?: string[];
};

async function resolveRecordingRefsForUi(
  db: D1Database,
  workspaceId: string,
  viewerD1UserId: string,
  ids: string[]
): Promise<UiRecordingRef[]> {
  const out: UiRecordingRef[] = [];
  for (const id of ids) {
    const rid = id.trim();
    if (!rid) continue;
    const row = await db
      .prepare(`SELECT user_id, title FROM recordings WHERE id = ?1 AND workspace_id = ?2`)
      .bind(rid, workspaceId)
      .first<{ user_id: string; title: string | null }>();
    if (!row) continue;
    const allowed = await viewerCanAccessWorkspaceRecording(
      db,
      workspaceId,
      rid,
      row.user_id,
      viewerD1UserId
    );
    if (!allowed) continue;
    out.push({
      id: rid,
      title: (typeof row.title === 'string' && row.title.trim() ? row.title : 'Recording').trim(),
    });
  }
  return out;
}

/** User + assistant lines for dashboard transcript (tool rows omitted). */
export async function loadUiChatTurns(
  db: D1Database,
  threadId: string,
  workspaceId: string,
  viewerD1UserId: string
): Promise<UiChatTurn[]> {
  const rows = await db
    .prepare(
      `SELECT id, role, content_json, created_at FROM (
         SELECT id, role, content_json, created_at, sort_key FROM agent_messages
         WHERE thread_id = ?1 AND role IN ('user', 'assistant')
         ORDER BY sort_key DESC LIMIT 200
       ) ORDER BY sort_key ASC`
    )
    .bind(threadId)
    .all<{ id: string; role: string; content_json: string; created_at: number }>();
  const out: UiChatTurn[] = [];
  for (const r of rows.results ?? []) {
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(r.content_json) as Record<string, unknown>;
    } catch {
      continue;
    }
    const createdAt = (r.created_at ?? 0) * 1000;
    if (r.role === 'user') {
      const rawIds = j.recordingIds;
      const ids = Array.isArray(rawIds)
        ? (rawIds as unknown[]).filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [];
      let recordings: UiRecordingRef[] | undefined;
      if (ids.length > 0) {
        recordings = await resolveRecordingRefsForUi(db, workspaceId, viewerD1UserId, ids);
      }
      out.push({
        id: r.id,
        role: 'user',
        text: String(j.text ?? ''),
        createdAt,
        ...(recordings && recordings.length ? { recordings } : {}),
      });
      continue;
    }
    const text = typeof j.text === 'string' ? j.text : '';
    out.push({ id: r.id, role: 'assistant', text, createdAt });
  }
  return out;
}

/** branch_anchor_message_id → child thread ids (ordered by branch creation time). */
export async function loadBranchChildThreadsByAnchor(
  db: D1Database,
  parentThreadId: string
): Promise<Map<string, string[]>> {
  const rows = await db
    .prepare(
      `SELECT branch_anchor_message_id, child_thread_id FROM agent_branch_roots
       WHERE parent_thread_id = ?1 ORDER BY created_at ASC`
    )
    .bind(parentThreadId)
    .all<{ branch_anchor_message_id: string; child_thread_id: string }>();
  const map = new Map<string, string[]>();
  for (const r of rows.results ?? []) {
    const arr = map.get(r.branch_anchor_message_id) ?? [];
    arr.push(r.child_thread_id);
    map.set(r.branch_anchor_message_id, arr);
  }
  return map;
}

/** OpenRouter/OpenAI-compatible `messages[]` rebuilt from persisted rows (order by sort_key). */
export async function loadOpenAiMessages(db: D1Database, threadId: string): Promise<Array<Record<string, unknown>>> {
  const rows = await db
    .prepare(LATEST_HISTORY_ROWS_SQL)
    .bind(threadId, HISTORY_ROW_LIMIT)
    .all<{ role: string; content_json: string }>();
  const messages: Array<Record<string, unknown>> = [];
  for (const r of dropLeadingRowsUntilUser(rows.results ?? [])) {
    const j = parseContentJson(r.content_json);
    if (!j) continue;
    if (r.role === 'user') {
      messages.push({ role: 'user', content: String(j.text ?? '') });
    } else if (r.role === 'assistant') {
      const m: Record<string, unknown> = { role: 'assistant' };
      if (Array.isArray(j.tool_calls)) {
        if (typeof j.text === 'string' && j.text.length > 0) {
          m.content = [{ type: 'text', text: j.text }];
        } else {
          m.content = null;
        }
        m.tool_calls = j.tool_calls;
      } else {
        m.content = typeof j.text === 'string' ? j.text : '';
      }
      messages.push(m);
    } else if (r.role === 'tool') {
      messages.push({
        role: 'tool',
        tool_call_id: String(j.tool_call_id ?? ''),
        content: typeof j.content === 'string' ? j.content : JSON.stringify(j.content),
      });
    }
  }
  return repairToolCallPairs(messages);
}

export async function nextStreamSeq(db: D1Database, threadId: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COALESCE(MAX(seq), 0) AS m FROM agent_stream_events WHERE thread_id = ?1`)
    .bind(threadId)
    .first<{ m: number }>();
  return (row?.m ?? 0) + 1;
}

/** Largest committed `seq` for the thread (0 if none yet). Useful for `lastSeq` on recoverable interruptions. */
export async function maxCommittedStreamSeq(db: D1Database, threadId: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COALESCE(MAX(seq), 0) AS m FROM agent_stream_events WHERE thread_id = ?1`)
    .bind(threadId)
    .first<{ m: number }>();
  return row?.m ?? 0;
}

export async function createAgentThread(
  db: D1Database,
  workspaceId: string,
  creatorD1UserId: string,
  title: string | null,
  parentThreadId: string | null,
  now: number
): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO agent_threads (
         id, workspace_id, created_by_user_id, title, status,
         last_error, continuation_revision, parent_thread_id, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, 'idle', NULL, 0, ?5, ?6, ?6)`
    )
    .bind(id, workspaceId, creatorD1UserId, title ?? null, parentThreadId, now)
    .run();
  return id;
}

export async function setThreadStatus(
  db: D1Database,
  threadId: string,
  status: string,
  lastError: string | null,
  now: number
): Promise<void> {
  await db
    .prepare(`UPDATE agent_threads SET status = ?1, last_error = ?2, updated_at = ?3 WHERE id = ?4`)
    .bind(status, lastError, now, threadId)
    .run();
}

export async function getThreadRow(
  db: D1Database,
  threadId: string,
  workspaceId: string,
  creatorD1UserId: string | null
) {
  const q =
    creatorD1UserId != null
      ? db
          .prepare(
            `SELECT id, workspace_id, created_by_user_id, status, last_error,
                    continuation_revision, parent_thread_id, created_at, updated_at
             FROM agent_threads WHERE id = ?1 AND workspace_id = ?2 AND created_by_user_id = ?3`
          )
          .bind(threadId, workspaceId, creatorD1UserId)
      : db
          .prepare(
            `SELECT id, workspace_id, created_by_user_id, status, last_error,
                    continuation_revision, parent_thread_id, created_at, updated_at
             FROM agent_threads WHERE id = ?1 AND workspace_id = ?2`
          )
          .bind(threadId, workspaceId);
  return q.first<{
    id: string;
    workspace_id: string;
    created_by_user_id: string;
    status: string;
    last_error: string | null;
    continuation_revision: number;
    parent_thread_id: string | null;
    created_at: number;
    updated_at: number;
  }>();
}

export async function bumpContinuationRevision(
  db: D1Database,
  threadId: string,
  now: number
): Promise<number> {
  await db
    .prepare(
      `UPDATE agent_threads SET continuation_revision = continuation_revision + 1, updated_at = ?1 WHERE id = ?2`
    )
    .bind(now, threadId)
    .run();
  const row = await db
    .prepare(`SELECT continuation_revision FROM agent_threads WHERE id = ?1`)
    .bind(threadId)
    .first<{ continuation_revision: number }>();
  return row?.continuation_revision ?? 0;
}

/** Rename a root agent thread owned by the user (returns whether a row was updated). */
export async function renameAgentThreadForOwner(
  db: D1Database,
  threadId: string,
  workspaceId: string,
  creatorD1UserId: string,
  title: string,
  now: number
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE agent_threads SET title = ?1, updated_at = ?2
       WHERE id = ?3 AND workspace_id = ?4 AND created_by_user_id = ?5 AND parent_thread_id IS NULL`
    )
    .bind(title.trim(), now, threadId, workspaceId, creatorD1UserId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

/** Delete a root agent thread and its delegate sub-threads (cascades messages/events). Returns whether the root was deleted. */
export async function deleteAgentThreadForOwner(
  db: D1Database,
  threadId: string,
  workspaceId: string,
  creatorD1UserId: string
): Promise<boolean> {
  /**
   * `parent_thread_id` is `ON DELETE SET NULL`, so delegate sub-threads would otherwise survive as
   * orphan root threads. Delete all descendants first (guarded by root ownership), then the root,
   * in one transactional batch.
   */
  const [, res] = await db.batch([
    db
      .prepare(
        `WITH RECURSIVE descendants(id) AS (
           SELECT id FROM agent_threads WHERE parent_thread_id = ?1
           UNION
           SELECT t.id FROM agent_threads t JOIN descendants d ON t.parent_thread_id = d.id
         )
         DELETE FROM agent_threads
         WHERE id IN (SELECT id FROM descendants)
           AND EXISTS (
             SELECT 1 FROM agent_threads r
             WHERE r.id = ?1 AND r.workspace_id = ?2 AND r.created_by_user_id = ?3 AND r.parent_thread_id IS NULL
           )`
      )
      .bind(threadId, workspaceId, creatorD1UserId),
    db
      .prepare(
        `DELETE FROM agent_threads
         WHERE id = ?1 AND workspace_id = ?2 AND created_by_user_id = ?3 AND parent_thread_id IS NULL`
      )
      .bind(threadId, workspaceId, creatorD1UserId),
  ]);
  return (res?.meta?.changes ?? 0) > 0;
}
