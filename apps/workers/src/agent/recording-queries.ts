import type { PaperBindings } from '../types';
import { viewerCanAccessWorkspaceRecording } from '../lib/recording-access';

const MAX_TRANSCRIPT_CHARS = 220_000;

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

  const md = typeof r.transcript_markdown === 'string' ? r.transcript_markdown.trim() : '';
  if (md.length > 0) {
    return { ok: true, text: md.slice(0, MAX_TRANSCRIPT_CHARS) };
  }

  const segs = await db
    .prepare(
      `SELECT text FROM recording_transcript_segments
       WHERE recording_id = ?1
       ORDER BY sequence ASC`
    )
    .bind(recordingId)
    .all<{ text: string }>();

  let text = (segs.results ?? []).map((s) => s.text).join('\n');
  const ai =
    typeof r.ai_summary_markdown === 'string' && r.ai_summary_markdown.trim().length > 0
      ? `\n\n--- Summary ---\n${r.ai_summary_markdown.trim()}`
      : '';
  text = (text + ai).trim();
  if (!text) {
    return {
      ok: true,
      text: '[No transcript text available yet for this meeting (still processing or empty).]',
    };
  }
  return { ok: true, text: text.slice(0, MAX_TRANSCRIPT_CHARS) };
}
