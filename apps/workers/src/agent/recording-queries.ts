import type { PaperBindings } from '../types';
import { viewerCanAccessWorkspaceRecording } from '../lib/recording-access';

const MAX_AGENT_RECORDING_CONTEXT_CHARS = 48_000;
const MAX_AGENT_TRANSCRIPT_EXCERPT_CHARS = 32_000;
const MAX_AGENT_SUMMARY_CHARS = 14_000;
const MAX_AGENT_TRANSCRIPT_SEGMENTS = 900;

function trimForAgentContext(s: string, max: number): string {
  const t = s.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max).trimEnd()}\n...[truncated for chat context]`;
}

function combineRecordingContext(parts: Array<string | null | undefined>): string {
  return trimForAgentContext(
    parts
      .map((p) => p?.trim() ?? '')
      .filter(Boolean)
      .join('\n\n'),
    MAX_AGENT_RECORDING_CONTEXT_CHARS
  );
}

/** `dateYmd` must be `YYYY-MM-DD` interpreted in **UTC** for `started_at`/`created_at` timestamps. */
export async function listWorkspaceRecordingsOnUtcDay(
  db: NonNullable<PaperBindings['DB']>,
  workspaceId: string,
  viewerD1UserId: string,
  dateYmd: string
): Promise<
  Array<{
    id: string;
    title: string | null;
    startedAt: number | null;
    createdAt: number;
    status: string;
  }>
> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) {
    return [];
  }

  const rows = await db
    .prepare(
      `SELECT r.id, r.title, r.started_at, r.created_at, r.status
       FROM recordings r
       WHERE r.workspace_id = ?1
         AND (
           r.user_id = ?2
           OR EXISTS (
             SELECT 1 FROM recording_shares sh
             WHERE sh.recording_id = r.id
               AND sh.shared_with_user_id = ?2
               AND sh.workspace_id = r.workspace_id
           )
         )
         AND strftime('%Y-%m-%d', datetime(COALESCE(r.started_at, r.created_at), 'unixepoch')) = ?3
       ORDER BY COALESCE(r.started_at, r.created_at) DESC
       LIMIT 50`
    )
    .bind(workspaceId, viewerD1UserId, dateYmd)
    .all<{ id: string; title: string | null; started_at: number | null; created_at: number; status: string }>();

  return (rows.results ?? []).map((r) => ({
    id: r.id,
    title: r.title ?? null,
    startedAt: r.started_at,
    createdAt: r.created_at,
    status: r.status,
  }));
}

export async function fetchRecordingTranscriptForAgent(
  db: NonNullable<PaperBindings['DB']>,
  workspaceId: string,
  viewerD1UserId: string,
  recordingId: string
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const r = await db
    .prepare(
      `SELECT r.id, r.user_id, r.transcript_markdown, r.ai_summary_markdown
       FROM recordings r
       WHERE r.id = ?1 AND r.workspace_id = ?2`
    )
    .bind(recordingId, workspaceId)
    .first<{
      id: string;
      user_id: string;
      transcript_markdown: string | null;
      ai_summary_markdown: string | null;
    }>();
  if (!r) {
    return { ok: false, error: 'recording_not_found' };
  }

  const allowed = await viewerCanAccessWorkspaceRecording(
    db,
    workspaceId,
    recordingId,
    r.user_id,
    viewerD1UserId
  );
  if (!allowed) {
    return { ok: false, error: 'forbidden' };
  }

  const summary =
    typeof r.ai_summary_markdown === 'string' && r.ai_summary_markdown.trim().length > 0
      ? `--- Stored AI summary ---\n${trimForAgentContext(r.ai_summary_markdown, MAX_AGENT_SUMMARY_CHARS)}`
      : '';

  const md = typeof r.transcript_markdown === 'string' ? r.transcript_markdown.trim() : '';
  if (md.length > 0) {
    const transcript = `--- Transcript excerpt ---\n${trimForAgentContext(md, MAX_AGENT_TRANSCRIPT_EXCERPT_CHARS)}`;
    return { ok: true, text: combineRecordingContext([summary, transcript]) };
  }

  const segs = await db
    .prepare(
      `SELECT text FROM recording_transcript_segments
       WHERE recording_id = ?1
       ORDER BY sequence ASC
       LIMIT ?2`
    )
    .bind(recordingId, MAX_AGENT_TRANSCRIPT_SEGMENTS + 1)
    .all<{ text: string }>();

  const lines: string[] = [];
  let chars = 0;
  let truncated = false;
  for (const s of (segs.results ?? []).slice(0, MAX_AGENT_TRANSCRIPT_SEGMENTS)) {
    const line = s.text.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (chars + line.length + 1 > MAX_AGENT_TRANSCRIPT_EXCERPT_CHARS) {
      truncated = true;
      break;
    }
    lines.push(line);
    chars += line.length + 1;
  }
  if ((segs.results ?? []).length > lines.length) truncated = true;

  const transcript =
    lines.length > 0
      ? `--- Transcript excerpt ---\n${lines.join('\n')}${truncated ? '\n...[truncated for chat context]' : ''}`
      : '';
  const text = combineRecordingContext([summary, transcript]);
  if (!text) {
    return {
      ok: true,
      text: '[No transcript text available yet for this meeting (still processing or empty).]',
    };
  }
  return { ok: true, text };
}
