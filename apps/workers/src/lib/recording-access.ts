import type { PaperBindings } from '../types';

type Db = NonNullable<PaperBindings['DB']>;

/** A current member of the workspace (a removed member is not). */
export async function isWorkspaceMember(db: Db, workspaceId: string, d1UserId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS ok FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2 LIMIT 1')
    .bind(workspaceId, d1UserId)
    .first<{ ok: number }>();
  return row != null;
}

/**
 * The recorder, while still a member of the recording's workspace: may edit, share, delete or
 * re-run it. Recordings belong to the workspace, so a removed member loses them too.
 */
export async function viewerOwnsWorkspaceRecording(
  db: Db,
  workspaceId: string,
  recordingOwnerD1UserId: string,
  viewerD1UserId: string
): Promise<boolean> {
  if (recordingOwnerD1UserId !== viewerD1UserId) return false;
  return isWorkspaceMember(db, workspaceId, viewerD1UserId);
}

/**
 * Recorder (while a member of the workspace), shared viewer, or email matched
 * `recording_participant_invites` for this recording.
 */
export async function viewerCanAccessWorkspaceRecording(
  db: Db,
  workspaceId: string,
  recordingId: string,
  recordingOwnerD1UserId: string,
  viewerD1UserId: string
): Promise<boolean> {
  if (recordingOwnerD1UserId === viewerD1UserId) return isWorkspaceMember(db, workspaceId, viewerD1UserId);
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM recording_shares
       WHERE recording_id = ?1 AND shared_with_user_id = ?2 AND workspace_id = ?3
       LIMIT 1`
    )
    .bind(recordingId, viewerD1UserId, workspaceId)
    .first<{ ok: number }>();
  if (row != null) return true;

  const viewer = await db
    .prepare(`SELECT lower(trim(email)) AS em FROM users WHERE id = ?1`)
    .bind(viewerD1UserId)
    .first<{ em: string | null }>();
  const em = viewer?.em?.trim().toLowerCase();
  if (!em) return false;

  const invite = await db
    .prepare(
      `SELECT 1 AS ok FROM recording_participant_invites pi
       INNER JOIN recordings r ON r.id = pi.recording_id AND r.workspace_id = ?3 AND r.id = ?1
       WHERE lower(trim(pi.email)) = ?2 AND r.user_id != ?4 LIMIT 1`
    )
    .bind(recordingId, em, workspaceId, viewerD1UserId)
    .first<{ ok: number }>();
  return invite != null;
}
