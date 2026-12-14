import { getR2Object } from '../lib/r2-put';
import type { PaperBindings } from '../types';
import { MAX_TOOL_OUTPUT_CHARS } from './context';
import { fetchRecordingTranscriptForAgent } from './recording-queries';
import { bytesToModelParts } from './attachment-text';
import { loadThreadRecordingForViewer, recordingDisplayTitle, type ThreadRecordingRow } from './thread-recordings';
import { mimeBase, AGENT_ATTACHMENT_MAX_BYTES } from './attachment-allowlist';
import {
  HISTORY_ROW_LIMIT,
  LATEST_HISTORY_ROWS_SQL,
  dropLeadingRowsUntilUser,
  parseContentJson,
  repairToolCallPairs,
} from './history-repair';

const MAX_ATTACHMENT_READ_BYTES = AGENT_ATTACHMENT_MAX_BYTES;

/**
 * Context budget for replayed history. Meetings and file attachments are expanded in full only for
 * the newest user turns; older turns get one-line placeholders (the model can re-read a meeting
 * with the recording tools; a meeting shared from another workspace keeps its stored summary, see
 * `recordingBlocksForModel`). A meeting attached in several turns is expanded only in the last one.
 * Replayed tool output is capped in total, oldest dropped first.
 */
const FULL_CONTEXT_RECENT_USER_TURNS = 2;
/** Stored summary kept for a shared meeting in an older turn (a full block is up to 24k chars). */
const OLDER_SHARED_SUMMARY_CHARS = 4_000;
const MAX_REPLAYED_TOOL_OUTPUT_CHARS = 96_000;
const OMITTED_TOOL_OUTPUT = '[Earlier tool output omitted to save context.]';

function utcDay(sec: number | null | undefined): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec)) return null;
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

function meetingHeader(title: string, day: string | null): string {
  return `--- Attached Paper meeting: "${title}"${day ? ` (${day})` : ''} ---`;
}

/** Short stand-in for a meeting attached in an older turn (title + how to re-read it). */
function recordingPlaceholderBlock(title: string, day: string | null): string {
  return (
    `${meetingHeader(title, day)}\n` +
    `[Transcript omitted from this older message to save context. Unless a later message includes it, ` +
    `re-read it with paper_list_recordings_for_date${day ? ` (date "${day}")` : ''} and paper_get_recording_transcript.]`
  );
}

/**
 * A meeting shared from another workspace, attached in an older turn: its stored summary only. The
 * recording tools cannot read it (they see only the thread's workspace), so the summary stays.
 */
async function sharedRecordingSummaryBlock(
  db: PaperBindings['DB'],
  rec: ThreadRecordingRow,
  title: string,
  day: string | null
): Promise<string> {
  const row = await db
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(ai_summary_markdown), ''), summary_markdown) AS summary FROM recordings WHERE id = ?1 AND workspace_id = ?2`
    )
    .bind(rec.id, rec.workspaceId)
    .first<{ summary: string | null }>();
  const summary = row?.summary?.trim() ?? '';
  const body = !summary
    ? '[No stored summary for this meeting.]'
    : summary.length > OLDER_SHARED_SUMMARY_CHARS
      ? `${summary.slice(0, OLDER_SHARED_SUMMARY_CHARS).trimEnd()}\n…[truncated]`
      : summary;
  return (
    `${meetingHeader(title, day)}\n` +
    `[Shared with the user from another workspace. Transcript omitted from this older message to save context; ` +
    `its stored summary follows. The recording tools cannot read this meeting: if the answer needs more than ` +
    `this summary, ask the user to attach the meeting again.]\n\n${body}`
  );
}

/** Trimmed, de-duplicated `recordingIds` of a stored user message. */
function recordingIdsOf(j: Record<string, unknown> | null): string[] {
  const raw = j?.recordingIds;
  if (!Array.isArray(raw)) return [];
  const ids = (raw as unknown[]).filter((x): x is string => typeof x === 'string').map((x) => x.trim());
  return [...new Set(ids.filter((x) => x.length > 0))];
}

/** Replace the oldest replayed tool outputs once their total exceeds the budget. */
function capReplayedToolOutput(messages: Array<Record<string, unknown>>): void {
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'tool' || typeof m.content !== 'string') continue;
    if (used + m.content.length > MAX_REPLAYED_TOOL_OUTPUT_CHARS) {
      m.content = OMITTED_TOOL_OUTPUT;
      continue;
    }
    used += m.content.length;
  }
}

/**
 * Meeting blocks prepended to a user turn that attached recordings. Recent turns get the transcript
 * (and stored summary); older turns get a placeholder the model can follow with the recording tools.
 * Those tools only see the thread's own workspace, so a meeting shared with the user from another
 * workspace keeps its stored summary in older turns instead. A meeting attached again in a later
 * turn is only referenced here: it is expanded once, in the last turn that attached it.
 */
async function recordingBlocksForModel(
  db: PaperBindings['DB'],
  threadWorkspaceId: string,
  viewerD1UserId: string,
  recordingIds: string[],
  fullContext: boolean,
  attachedAgainLater: (recordingId: string) => boolean
): Promise<string> {
  const blocks: string[] = [];
  for (const id of recordingIds) {
    const rec = await loadThreadRecordingForViewer(db, viewerD1UserId, id);
    if (!rec) {
      blocks.push(
        `--- Attached Paper meeting (no longer available) ---\n` +
          `[This meeting was deleted or is no longer shared with the user.]`
      );
      continue;
    }
    const title = recordingDisplayTitle(rec, 'Untitled meeting');
    const day = utcDay(rec.startedAt ?? rec.createdAt);
    if (attachedAgainLater(id)) {
      blocks.push(`${meetingHeader(title, day)}\n[Attached again in a later message, which gives its content.]`);
      continue;
    }
    if (!fullContext) {
      blocks.push(
        rec.workspaceId !== threadWorkspaceId
          ? await sharedRecordingSummaryBlock(db, rec, title, day)
          : recordingPlaceholderBlock(title, day)
      );
      continue;
    }
    const tr = await fetchRecordingTranscriptForAgent(db, rec.workspaceId, viewerD1UserId, id);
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
  viewerD1UserId: string,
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
  const sharedTitles: string[] = [];
  for (const id of idSet) {
    const rec = await loadThreadRecordingForViewer(db, viewerD1UserId, id);
    if (!rec) continue;
    const t = recordingDisplayTitle(rec, 'Untitled meeting');
    titles.push(t);
    if (rec.workspaceId !== workspaceId) sharedTitles.push(t);
  }
  if (!titles.length) return '';

  const list = titles.map((t) => `«${t}»`).join('; ');
  const sharedNote = sharedTitles.length
    ? `Meetings shared with the user from another workspace (${sharedTitles.map((t) => `«${t}»`).join('; ')}) cannot be listed or read with the recording tools: recent messages that attached them give the transcript, older ones their stored summary only. `
    : '';
  return (
    `## Thread-scoped meetings (keep in mind)\n` +
    `Earlier user turns in this conversation contain blocks starting \`--- Attached Paper meeting:\` for: ${list}. ` +
    `For meetings attached in the most recent user turns, the transcript and any stored notes are in those **user** messages—re-read them before asking for clarification. ` +
    `Older turns carry a short placeholder with the meeting's UTC date instead; to re-read such a meeting, call paper_list_recordings_for_date with that date, then paper_get_recording_transcript. ` +
    sharedNote +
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

  const windowRows = dropLeadingRowsUntilUser(rows.results ?? []);
  const userRowCount = windowRows.filter((r) => r.role === 'user').length;
  let userRowsSeen = 0;

  /** The last user turn (counted like `userRowsSeen` below) that attached each recording. */
  const lastTurnWith = new Map<string, number>();
  let turn = 0;
  for (const r of windowRows) {
    if (r.role !== 'user') continue;
    const j = parseContentJson(r.content_json);
    if (!j) continue;
    turn += 1;
    for (const id of recordingIdsOf(j)) lastTurnWith.set(id, turn);
  }

  for (const r of windowRows) {
    const j = parseContentJson(r.content_json);
    if (!j) continue;
    if (r.role === 'user') {
      userRowsSeen += 1;
      const fullContext = userRowCount - userRowsSeen < FULL_CONTEXT_RECENT_USER_TURNS;
      const text = String(j.text ?? '');
      const recordingIds = recordingIdsOf(j);
      const thisTurn = userRowsSeen;
      const prefix =
        recordingIds.length > 0
          ? await recordingBlocksForModel(
              db,
              workspaceId,
              viewerD1UserId,
              recordingIds,
              fullContext,
              (id) => (lastTurnWith.get(id) ?? 0) > thisTurn
            )
          : '';
      const combinedText = [prefix, text].filter((s) => s.trim().length > 0).join('\n\n');

      const rawAtt = j.attachments;
      const attachments = Array.isArray(rawAtt)
        ? (rawAtt as Array<{ objectKey?: unknown; mimeType?: unknown; fileName?: unknown }>)
        : [];
      const validAtt = attachments.filter(
        (a) => typeof a.objectKey === 'string' && typeof a.mimeType === 'string'
      ) as Array<{ objectKey: string; mimeType: string; fileName?: string }>;

      if (validAtt.length > 0 && !fullContext) {
        const names = validAtt
          .map((a) => (typeof a.fileName === 'string' && a.fileName.trim() ? a.fileName.trim() : 'file'))
          .join(', ');
        const note = `[Attachments from this older message omitted to save context: ${names}. Ask the user to re-attach if their contents are needed.]`;
        messages.push({ role: 'user', content: [combinedText, note].filter((x) => x.trim().length > 0).join('\n\n') });
        continue;
      }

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

  capReplayedToolOutput(messages);
  return repairToolCallPairs(messages);
}
