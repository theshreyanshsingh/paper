import type { PaperBindings } from '../types';

/** Recorder, or a teammate with an explicit row in `recording_shares`. */
export async function viewerCanAccessWorkspaceRecording(
  db: NonNullable<PaperBindings['DB']>,
  workspaceId: string,
  recordingId: string,
  recordingOwnerD1UserId: string,
  viewerD1UserId: string
): Promise<boolean> {
  if (recordingOwnerD1UserId === viewerD1UserId) return true;
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM recording_shares
       WHERE recording_id = ?1 AND shared_with_user_id = ?2 AND workspace_id = ?3
       LIMIT 1`
    )
    .bind(recordingId, viewerD1UserId, workspaceId)
    .first<{ ok: number }>();
  return row != null;
}
