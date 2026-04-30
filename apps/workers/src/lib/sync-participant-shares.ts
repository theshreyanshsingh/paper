import type { D1Database } from '@cloudflare/workers-types';

/**
 * When a workspace member joins (or accepts an invite), grant any pending participant-invite shares
 * for their email in that workspace.
 */
export async function syncParticipantSharesForWorkspaceMember(
  db: D1Database,
  input: { workspaceId: string; memberUserId: string; memberEmailLower: string }
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const rows = await db
    .prepare(
      `SELECT pi.recording_id, r.user_id AS owner_id
       FROM recording_participant_invites pi
       INNER JOIN recordings r ON r.id = pi.recording_id AND r.workspace_id = ?1
       WHERE lower(trim(pi.email)) = ?2`
    )
    .bind(input.workspaceId, input.memberEmailLower)
    .all<{ recording_id: string; owner_id: string }>();

  for (const r of rows.results ?? []) {
    if (r.owner_id === input.memberUserId) {
      continue;
    }
    const sid = crypto.randomUUID();
    await db
      .prepare(
        `INSERT OR IGNORE INTO recording_shares (id, recording_id, workspace_id, shared_with_user_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`
      )
      .bind(sid, r.recording_id, input.workspaceId, input.memberUserId, now)
      .run();
  }
}

/**
 * If `participantEmailLower` matches any Paper user, add a share row (they need not be in this workspace yet).
 */
export async function tryGrantShareForParticipantEmail(
  db: D1Database,
  input: {
    workspaceId: string;
    recordingId: string;
    ownerUserId: string;
    participantEmailLower: string;
    nowSec: number;
  }
): Promise<void> {
  const emailLower = input.participantEmailLower.trim().toLowerCase();
  if (!emailLower) {
    return;
  }
  const row = await db
    .prepare(`SELECT id FROM users WHERE lower(trim(email)) = ?1 LIMIT 1`)
    .bind(emailLower)
    .first<{ id: string }>();
  if (!row || row.id === input.ownerUserId) {
    return;
  }
  const sid = crypto.randomUUID();
  await db
    .prepare(
      `INSERT OR IGNORE INTO recording_shares (id, recording_id, workspace_id, shared_with_user_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5)`
    )
    .bind(sid, input.recordingId, input.workspaceId, row.id, input.nowSec)
    .run();
}

/**
 * Backfill `recording_shares` for every participant-invite row matching this user's email (any workspace).
 * Call after login / web_user_map resolution so invitees see Shared with me + recording URLs without joining the host workspace.
 */
export async function syncParticipantInviteSharesForUser(
  db: D1Database,
  input: { memberUserId: string; memberEmailLower: string }
): Promise<void> {
  const emailLower = input.memberEmailLower.trim().toLowerCase();
  if (!emailLower) return;
  const now = Math.floor(Date.now() / 1000);
  const rows = await db
    .prepare(
      `SELECT pi.recording_id, r.workspace_id, r.user_id AS owner_id
       FROM recording_participant_invites pi
       INNER JOIN recordings r ON r.id = pi.recording_id
       WHERE lower(trim(pi.email)) = ?1`
    )
    .bind(emailLower)
    .all<{ recording_id: string; workspace_id: string; owner_id: string }>();

  for (const r of rows.results ?? []) {
    if (r.owner_id === input.memberUserId) continue;
    const sid = crypto.randomUUID();
    await db
      .prepare(
        `INSERT OR IGNORE INTO recording_shares (id, recording_id, workspace_id, shared_with_user_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`
      )
      .bind(sid, r.recording_id, r.workspace_id, input.memberUserId, now)
      .run();
  }
}
