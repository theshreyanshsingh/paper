import type { D1Database } from '@cloudflare/workers-types';

/**
 * When a workspace member joins (or accepts an invite), grant any pending participant-invite shares
 * for their email in that workspace.
 */
export async function syncParticipantSharesForWorkspaceMember(
  db: D1Database,
  input: { workspaceId: string; memberUserId: string; memberEmailLower: string }
): Promise<void> {
  const emailLower = input.memberEmailLower.trim().toLowerCase();
  if (!emailLower) return;
  const now = Math.floor(Date.now() / 1000);
  /** Invite emails are stored trimmed + lower-cased, so `pi.email = ?` can use its index. */
  const rows = await db
    .prepare(
      `SELECT pi.recording_id
       FROM recording_participant_invites pi
       INNER JOIN recordings r ON r.id = pi.recording_id AND r.workspace_id = ?1
       WHERE pi.email = ?2 AND r.user_id != ?3
         AND NOT EXISTS (
           SELECT 1 FROM recording_shares sh
           WHERE sh.recording_id = pi.recording_id AND sh.shared_with_user_id = ?3
         )`
    )
    .bind(input.workspaceId, emailLower, input.memberUserId)
    .all<{ recording_id: string }>();
  await insertParticipantShares(
    db,
    (rows.results ?? []).map((r) => ({ recordingId: r.recording_id, workspaceId: input.workspaceId })),
    input.memberUserId,
    now
  );
}

/** `INSERT OR IGNORE` share rows in chunked batches (one round-trip per chunk instead of per row). */
async function insertParticipantShares(
  db: D1Database,
  rows: { recordingId: string; workspaceId: string }[],
  userId: string,
  now: number
): Promise<void> {
  const CHUNK = 50;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const stmts = rows.slice(i, i + CHUNK).map((r) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO recording_shares (id, recording_id, workspace_id, shared_with_user_id, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5)`
        )
        .bind(crypto.randomUUID(), r.recordingId, r.workspaceId, userId, now)
    );
    if (stmts.length > 0) {
      await db.batch(stmts);
    }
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
  /**
   * Runs on every login: equality on the stored (trimmed, lower-cased) email uses
   * `idx_recording_participant_invites_email`, and NOT EXISTS skips shares that already exist.
   */
  const rows = await db
    .prepare(
      `SELECT pi.recording_id, r.workspace_id
       FROM recording_participant_invites pi
       INNER JOIN recordings r ON r.id = pi.recording_id
       WHERE pi.email = ?1 AND r.user_id != ?2
         AND NOT EXISTS (
           SELECT 1 FROM recording_shares sh
           WHERE sh.recording_id = pi.recording_id AND sh.shared_with_user_id = ?2
         )`
    )
    .bind(emailLower, input.memberUserId)
    .all<{ recording_id: string; workspace_id: string }>();
  await insertParticipantShares(
    db,
    (rows.results ?? []).map((r) => ({ recordingId: r.recording_id, workspaceId: r.workspace_id })),
    input.memberUserId,
    now
  );
}
