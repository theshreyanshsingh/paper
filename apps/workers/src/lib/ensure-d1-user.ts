import type { D1Database } from '@cloudflare/workers-types';
import { ensureDefaultGeneralChannel } from './workspace-default-channel';

export type EnsureWebUserInput = {
  db: D1Database;
  webUserId: string;
  email: string;
  name: string | null;
};

/**
 * Map Postgres web user to D1 `users`, or create a new org+workspace+membership.
 */
export async function ensureD1UserForWeb(input: EnsureWebUserInput): Promise<{
  d1UserId: string;
  workspaceId: string;
}> {
  const { db, webUserId } = input;
  const email = input.email.trim().toLowerCase();
  const name = input.name?.trim() || null;
  const now = Math.floor(Date.now() / 1000);

  const mapped = await db
    .prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(webUserId)
    .first<{ d1_user_id: string }>();
  if (mapped) {
    const ws = await db
      .prepare(
        'SELECT workspace_id FROM workspace_members WHERE user_id = ?1 ORDER BY created_at LIMIT 1'
      )
      .bind(mapped.d1_user_id)
      .first<{ workspace_id: string }>();
    if (ws) {
      return { d1UserId: mapped.d1_user_id, workspaceId: ws.workspace_id };
    }
    return bootstrapWorkspaceForUser(db, mapped.d1_user_id, now);
  }

  const byEmail = await db
    .prepare('SELECT id FROM users WHERE email = ?1')
    .bind(email)
    .first<{ id: string }>();
  if (byEmail) {
    await db
      .prepare(
        `INSERT OR REPLACE INTO web_user_map (web_user_id, d1_user_id, created_at)
         VALUES (?1, ?2, ?3)`
      )
      .bind(webUserId, byEmail.id, now)
      .run();
    const ws = await db
      .prepare(
        'SELECT workspace_id FROM workspace_members WHERE user_id = ?1 ORDER BY created_at LIMIT 1'
      )
      .bind(byEmail.id)
      .first<{ workspace_id: string }>();
    if (ws) {
      return { d1UserId: byEmail.id, workspaceId: ws.workspace_id };
    }
    return bootstrapWorkspaceForUser(db, byEmail.id, now);
  }

  const userId = crypto.randomUUID();
  const orgId = crypto.randomUUID();
  const orgSlug = `u-${userId.replace(/-/g, '').slice(0, 10)}`;
  const wsId = crypto.randomUUID();
  const omem = crypto.randomUUID();
  const wmem = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO users (id, email, email_verified_at, name, image_url, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?5)`
    )
    .bind(userId, email, now, name, now)
    .run();
  await db
    .prepare(
      `INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)`
    )
    .bind(orgId, 'Personal', orgSlug, now)
    .run();
  await db
    .prepare(
      `INSERT INTO organization_members (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)`
    )
    .bind(omem, orgId, userId, now)
    .run();
  await db
    .prepare(
      `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, ?2, 'Personal', 'personal', ?3, ?3)`
    )
    .bind(wsId, orgId, now)
    .run();
  await db
    .prepare(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)`
    )
    .bind(wmem, wsId, userId, now)
    .run();
  await ensureDefaultGeneralChannel(db, wsId, now, userId);
  await db
    .prepare(
      `INSERT OR REPLACE INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES (?1, ?2, ?3)`
    )
    .bind(webUserId, userId, now)
    .run();
  return { d1UserId: userId, workspaceId: wsId };
}

async function bootstrapWorkspaceForUser(
  db: D1Database,
  d1UserId: string,
  now: number
): Promise<{ d1UserId: string; workspaceId: string }> {
  const orgId = crypto.randomUUID();
  const orgSlug = `u-${d1UserId.replace(/-/g, '').slice(0, 10)}`;
  const wsId = crypto.randomUUID();
  const omem = crypto.randomUUID();
  const wmem = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)`
    )
    .bind(orgId, 'Personal', orgSlug, now)
    .run();
  await db
    .prepare(
      `INSERT INTO organization_members (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)`
    )
    .bind(omem, orgId, d1UserId, now)
    .run();
  await db
    .prepare(
      `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, ?2, 'Personal', 'personal', ?3, ?3)`
    )
    .bind(wsId, orgId, now)
    .run();
  await db
    .prepare(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)`
    )
    .bind(wmem, wsId, d1UserId, now)
    .run();
  await ensureDefaultGeneralChannel(db, wsId, now, d1UserId);
  return { d1UserId, workspaceId: wsId };
}
