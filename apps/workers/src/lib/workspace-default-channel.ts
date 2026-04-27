import type { D1Database } from '@cloudflare/workers-types';

const GENERAL_SLUG = 'general';
const GENERAL_NAME = 'general';

/**
 * If the workspace has no `general` channel, creates it and adds only `soleMemberUserId`
 * (e.g. workspace creator or the user who triggered a lazy backfill). Channel membership
 * is invite-only; we do not add the whole team automatically.
 */
export async function ensureDefaultGeneralChannel(
  db: D1Database,
  workspaceId: string,
  now: number,
  soleMemberUserId: string
): Promise<void> {
  const hasGeneral = await db
    .prepare('SELECT 1 AS ok FROM workspace_channels WHERE workspace_id = ?1 AND slug = ?2')
    .bind(workspaceId, GENERAL_SLUG)
    .first<{ ok: number }>();
  if (hasGeneral) {
    return;
  }

  const inWs = await db
    .prepare(
      'SELECT 1 AS ok FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2 LIMIT 1'
    )
    .bind(workspaceId, soleMemberUserId)
    .first<{ ok: number }>();
  if (!inWs) {
    return;
  }

  const channelId = crypto.randomUUID();
  const mId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO workspace_channels (id, workspace_id, slug, name, created_by_user_id, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
    )
    .bind(
      channelId,
      workspaceId,
      GENERAL_SLUG,
      GENERAL_NAME,
      soleMemberUserId,
      now,
      now
    )
    .run();
  await db
    .prepare(
      `INSERT INTO workspace_channel_members (id, channel_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4)`
    )
    .bind(mId, channelId, soleMemberUserId, now)
    .run();
}
