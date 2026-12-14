import type { PaperBindings } from '../types';
import { viewerCanAccessWorkspaceRecording } from '../lib/recording-access';

type Db = NonNullable<PaperBindings['DB']>;

/** A Paper recording referenced from an agent thread (attached to a user message). */
export type ThreadRecordingRow = {
  id: string;
  /** The recording's own workspace (may differ from the thread's; see {@link decideRecordingAttach}). */
  workspaceId: string;
  ownerUserId: string;
  title: string | null;
  startedAt: number | null;
  createdAt: number | null;
};

async function loadRecordingRow(db: Db, recordingId: string): Promise<ThreadRecordingRow | null> {
  const id = recordingId.trim();
  if (!id) return null;
  const r = await db
    .prepare(`SELECT id, workspace_id, user_id, title, started_at, created_at FROM recordings WHERE id = ?1`)
    .bind(id)
    .first<{
      id: string;
      workspace_id: string;
      user_id: string;
      title: string | null;
      started_at: number | null;
      created_at: number | null;
    }>();
  if (!r) return null;
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    ownerUserId: r.user_id,
    title: r.title,
    startedAt: r.started_at,
    createdAt: r.created_at,
  };
}

export async function isWorkspaceMember(db: Db, workspaceId: string, d1UserId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS ok FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2 LIMIT 1')
    .bind(workspaceId, d1UserId)
    .first<{ ok: number }>();
  return row != null;
}

/**
 * The user's own workspace: their first membership, i.e. the one `ensureD1UserForWeb` returns and
 * the web app uses when a request names no workspace (the personal workspace for web sign-ups).
 */
export async function homeWorkspaceIdForUser(db: Db, d1UserId: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?1 ORDER BY created_at LIMIT 1')
    .bind(d1UserId)
    .first<{ workspace_id: string }>();
  return row?.workspace_id ?? null;
}

export type RecordingAttachFacts = {
  /** The recording lives in the thread's workspace. */
  sameWorkspace: boolean;
  /** Recorder, explicit share, or participant invite: the rule that lets the viewer open the recording page. */
  viewerCanAccess: boolean;
  /** Only consulted when `sameWorkspace` is false. */
  viewerIsMemberOfRecordingWorkspace: boolean;
  /** Only consulted when `sameWorkspace` is false. */
  threadIsInViewerHomeWorkspace: boolean;
};

export type RecordingAttachDecision = { ok: true } | { ok: false; status: 400 | 403; error: string };

/**
 * May a user message in a thread reference this recording?
 *
 * - Recording in the thread's workspace: the viewer must be able to open it (unchanged rule).
 * - Recording in another workspace: allowed only when the viewer can already open it (it was shared
 *   with them), is **not** a member of its workspace (members ask in a thread in that workspace),
 *   and the thread lives in the viewer's own workspace. The thread never joins the recording's
 *   workspace, so the agent's recording tools still see only the viewer's own workspace; the shared
 *   recording reaches the model only through the message that attached it.
 */
export function decideRecordingAttach(f: RecordingAttachFacts): RecordingAttachDecision {
  if (f.sameWorkspace) {
    return f.viewerCanAccess ? { ok: true } : { ok: false, status: 403, error: 'Recording not accessible' };
  }
  /** Same answer as for an unknown id: don't reveal that a recording the viewer can't open exists. */
  if (!f.viewerCanAccess) return { ok: false, status: 400, error: 'Recording not found' };
  if (f.viewerIsMemberOfRecordingWorkspace) {
    return {
      ok: false,
      status: 403,
      error: 'This recording belongs to another of your workspaces. Ask about it in a new chat.',
    };
  }
  if (!f.threadIsInViewerHomeWorkspace) {
    return {
      ok: false,
      status: 403,
      error: 'A recording shared from another workspace can only be asked about in your own workspace.',
    };
  }
  return { ok: true };
}

/** Attach-time check for one recording id (see {@link decideRecordingAttach}). */
export async function checkRecordingAttachable(
  db: Db,
  threadWorkspaceId: string,
  viewerD1UserId: string,
  recordingId: string
): Promise<RecordingAttachDecision> {
  const rec = await loadRecordingRow(db, recordingId);
  if (!rec) return { ok: false, status: 400, error: 'Recording not found' };
  const sameWorkspace = rec.workspaceId === threadWorkspaceId;
  const viewerCanAccess = await viewerCanAccessWorkspaceRecording(
    db,
    rec.workspaceId,
    rec.id,
    rec.ownerUserId,
    viewerD1UserId
  );
  if (sameWorkspace || !viewerCanAccess) {
    return decideRecordingAttach({
      sameWorkspace,
      viewerCanAccess,
      viewerIsMemberOfRecordingWorkspace: false,
      threadIsInViewerHomeWorkspace: false,
    });
  }
  const [viewerIsMemberOfRecordingWorkspace, homeWorkspaceId] = await Promise.all([
    isWorkspaceMember(db, rec.workspaceId, viewerD1UserId),
    homeWorkspaceIdForUser(db, viewerD1UserId),
  ]);
  return decideRecordingAttach({
    sameWorkspace,
    viewerCanAccess,
    viewerIsMemberOfRecordingWorkspace,
    threadIsInViewerHomeWorkspace: homeWorkspaceId === threadWorkspaceId,
  });
}

/**
 * Read-time lookup for a recording already attached to a thread message: the row, or null when
 * it is gone or the viewer can no longer open it (e.g. the share was removed). Attach-time rules
 * ({@link checkRecordingAttachable}) decide which ids get into a thread in the first place.
 */
export async function loadThreadRecordingForViewer(
  db: Db,
  viewerD1UserId: string,
  recordingId: string
): Promise<ThreadRecordingRow | null> {
  const rec = await loadRecordingRow(db, recordingId);
  if (!rec) return null;
  const ok = await viewerCanAccessWorkspaceRecording(db, rec.workspaceId, rec.id, rec.ownerUserId, viewerD1UserId);
  return ok ? rec : null;
}

export function recordingDisplayTitle(rec: Pick<ThreadRecordingRow, 'title'> | null, fallback: string): string {
  const t = typeof rec?.title === 'string' ? rec.title.trim() : '';
  return t || fallback;
}
