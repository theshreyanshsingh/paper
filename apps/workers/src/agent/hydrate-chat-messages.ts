import { getR2Object } from '../lib/r2-put';
import type { PaperBindings } from '../types';
import { MAX_TOOL_OUTPUT_CHARS } from './context';
import { fetchRecordingTranscriptForAgent } from './recording-queries';
import { bytesToModelParts } from './attachment-text';
import { mimeBase, AGENT_ATTACHMENT_MAX_BYTES } from './attachment-allowlist';
import {
  HISTORY_ROW_LIMIT,
  LATEST_HISTORY_ROWS_SQL,
  dropLeadingRowsUntilUser,
  parseContentJson,
  repairToolCallPairs,
} from './history-repair';

const MAX_ATTACHMENT_READ_BYTES = AGENT_ATTACHMENT_MAX_BYTES;

async function recordingContextPrefixForModel(
  db: PaperBindings['DB'],
  workspaceId: string,
  viewerD1UserId: string,
  recordingIds: string[]
): Promise<string> {
  const blocks: string[] = [];
  for (const rid of recordingIds) {
    const id = rid.trim();
    if (!id) continue;
    const titleRow = await db
      .prepare(`SELECT title FROM recordings WHERE id = ?1 AND workspace_id = ?2`)
      .bind(id, workspaceId)
      .first<{ title: string | null }>();
    const title =
      typeof titleRow?.title === 'string' && titleRow.title.trim()
        ? titleRow.title.trim()
        : 'Untitled meeting';
    const tr = await fetchRecordingTranscriptForAgent(db, workspaceId, viewerD1UserId, id);
    const body = tr.ok
      ? tr.text.length > MAX_TOOL_OUTPUT_CHARS
        ? `${tr.text.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n…[truncated]`
        : tr.text
      : `[Could not load transcript (${tr.error})]`;
    blocks.push(
      `--- Attached Paper meeting: "${title}" ---\n` +
        `This block is the authoritative source for this meeting in this thread: it may include transcript lines and an appended stored AI summary section. ` +
        `Answer about this meeting from here first; do not ask the user for a calendar date to locate it. ` +
        `In user-facing replies say **meeting**, never “recording”. Do not expose raw internal IDs.\n\n` +
        `${body}`
    );
  }
  return blocks.join('\n\n');
}

/**
 * Lightweight reminder appended to **system** so later turns remember thread attachments.
 * Heavy transcript blobs stay once in hydrated user turns; we only duplicate titles here.
 */
export async function buildThreadMeetingScopeSupplement(
  db: PaperBindings['DB'],
  workspaceId: string,
  threadId: string
): Promise<string> {
  const rows = await db
    .prepare(
      `SELECT content_json FROM agent_messages WHERE thread_id = ?1 AND role = 'user' ORDER BY sort_key ASC`
    )
    .bind(threadId)
    .all<{ content_json: string }>();

  const idSet = new Set<string>();
  for (const row of rows.results ?? []) {
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(row.content_json) as Record<string, unknown>;
    } catch {
      continue;
    }
    const raw = j.recordingIds;
    if (!Array.isArray(raw)) continue;
    for (const x of raw as unknown[]) {
      if (typeof x === 'string' && x.trim()) idSet.add(x.trim());
    }
  }

  if (idSet.size === 0) return '';

  const titles: string[] = [];
  for (const id of idSet) {
    const row = await db
      .prepare(`SELECT title FROM recordings WHERE id = ?1 AND workspace_id = ?2`)
      .bind(id, workspaceId)
      .first<{ title: string | null }>();
    const t =
      typeof row?.title === 'string' && row.title.trim() ? row.title.trim() : 'Untitled meeting';
    titles.push(t);
  }
  if (!titles.length) return '';

  const list = titles.map((t) => `«${t}»`).join('; ');
  return (
    `## Thread-scoped meetings (keep in mind)\n` +
    `Earlier user turns in this conversation contain blocks starting \`--- Attached Paper meeting:\` for: ${list}. ` +
    `Transcript and any stored notes are already in those prior **user** messages—re-read them before asking for clarification. ` +
    `Do **not** ask users for UTC dates or calendar days just to locate these meetings.`
  );
}

/**
 * Loads OpenAI-compatible messages, hydrating user attachments from R2 into multimodal `content`.
 */
export async function loadOpenAiMessagesForModel(
  db: PaperBindings['DB'],
  env: PaperBindings,
  workspaceId: string,
  viewerD1UserId: string,
  threadId: string
): Promise<Array<Record<string, unknown>>> {
  const rows = await db
    .prepare(LATEST_HISTORY_ROWS_SQL)
    .bind(threadId, HISTORY_ROW_LIMIT)
    .all<{ role: string; content_json: string }>();

  const messages: Array<Record<string, unknown>> = [];

  for (const r of dropLeadingRowsUntilUser(rows.results ?? [])) {
    const j = parseContentJson(r.content_json);
    if (!j) continue;
    if (r.role === 'user') {
      const text = String(j.text ?? '');
      const rawRec = j.recordingIds;
      const recordingIds = Array.isArray(rawRec)
        ? (rawRec as unknown[]).filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [];
      let prefix = '';
      if (recordingIds.length > 0) {
        prefix = await recordingContextPrefixForModel(db, workspaceId, viewerD1UserId, recordingIds);
      }
      const combinedText = [prefix, text].filter((s) => s.trim().length > 0).join('\n\n');

      const rawAtt = j.attachments;
      const attachments = Array.isArray(rawAtt)
        ? (rawAtt as Array<{ objectKey?: unknown; mimeType?: unknown; fileName?: unknown }>)
        : [];
      const validAtt = attachments.filter(
        (a) => typeof a.objectKey === 'string' && typeof a.mimeType === 'string'
      ) as Array<{ objectKey: string; mimeType: string; fileName?: string }>;

      if (validAtt.length === 0) {
        messages.push({
          role: 'user',
          content: combinedText.length > 0 ? combinedText : '[empty]',
        });
        continue;
      }

      const contentParts: Array<Record<string, unknown>> = [];
      if (combinedText.trim().length > 0) {
        contentParts.push({ type: 'text', text: combinedText });
      }

      for (const att of validAtt) {
        const key = att.objectKey.trim();
        if (!key.startsWith(`agent-attachments/${workspaceId}/`)) {
          contentParts.push({
            type: 'text',
            text: '[Attachment omitted: invalid storage key]',
          });
          continue;
        }
        const got = await getR2Object(env, key);
        if (!got?.body) {
          contentParts.push({
            type: 'text',
            text: `[Attachment not found in storage: ${att.fileName ?? 'file'}]`,
          });
          continue;
        }
        const buf = await new Response(got.body).arrayBuffer();
        if (buf.byteLength > MAX_ATTACHMENT_READ_BYTES) {
          contentParts.push({
            type: 'text',
            text: `[Attachment too large: ${att.fileName ?? 'file'}]`,
          });
          continue;
        }

        let mime = att.mimeType.trim();
        const mb = mimeBase(mime);
        if ((!mime || mb === 'application/octet-stream') && got.contentType) {
          mime = got.contentType;
        }
        const fileName =
          typeof att.fileName === 'string' && att.fileName.trim()
            ? att.fileName.trim()
            : key.split('/').pop() ?? 'file';

        const bits = await bytesToModelParts({ mime, fileName, bytes: buf });
        for (const b of bits) contentParts.push(b);
      }

      if (contentParts.length === 1) {
        const only = contentParts[0] as { type?: string; text?: string };
        if (only.type === 'text' && typeof only.text === 'string') {
          messages.push({
            role: 'user',
            content: only.text.length > 0 ? only.text : '[empty]',
          });
          continue;
        }
      }

      messages.push({
        role: 'user',
        content: contentParts.length === 0 ? '[empty]' : contentParts,
      });
      continue;
    }

    if (r.role === 'assistant') {
      const m: Record<string, unknown> = { role: 'assistant' };
      const toolCalls = j.tool_calls;
      if (Array.isArray(toolCalls)) {
        if (typeof j.text === 'string' && j.text.length > 0) {
          m.content = [{ type: 'text', text: j.text }];
        } else {
          m.content = null;
        }
        m.tool_calls = toolCalls;
      } else {
        m.content = typeof j.text === 'string' ? j.text : '';
      }
      messages.push(m);
      continue;
    }

    if (r.role === 'tool') {
      messages.push({
        role: 'tool',
        tool_call_id: String(j.tool_call_id ?? ''),
        content: typeof j.content === 'string' ? j.content : JSON.stringify(j.content),
      });
    }
  }

  return repairToolCallPairs(messages);
}
