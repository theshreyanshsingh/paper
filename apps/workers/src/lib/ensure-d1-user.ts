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

  try {
    return await createUserWithPersonalWorkspace(db, webUserId, email, name, now);
  } catch (err) {
    /**
     * Most likely a concurrent first login won the race (UNIQUE on users.email). The batch is
     * transactional, so nothing partial was written — resolve via the existing-user path.
     */
    const raced = await db
      .prepare(
        `SELECT id FROM (
           SELECT m.d1_user_id AS id, 0 AS pri FROM web_user_map m WHERE m.web_user_id = ?2
           UNION ALL
           SELECT u.id AS id, 1 AS pri FROM users u WHERE u.email = ?1
         ) ORDER BY pri LIMIT 1`
      )
      .bind(email, webUserId)
      .first<{ id: string }>();
    if (!raced) throw err;
    await db
      .prepare(
        `INSERT OR IGNORE INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES (?1, ?2, ?3)`
      )
      .bind(webUserId, raced.id, now)
      .run();
    const ws = await firstWorkspaceForUser(db, raced.id);
    if (ws) return { d1UserId: raced.id, workspaceId: ws };
    return bootstrapWorkspaceForUser(db, raced.id, now);
  }
}

/** Org slugs are globally UNIQUE — always add randomness so retries/races never collide. */
function personalOrgSlug(): string {
  return `u-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

async function firstWorkspaceForUser(db: D1Database, d1UserId: string): Promise<string | null> {
  const ws = await db
    .prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?1 ORDER BY created_at LIMIT 1')
    .bind(d1UserId)
    .first<{ workspace_id: string }>();
  return ws?.workspace_id ?? null;
}

/** Statements that create the default `general` channel with `userId` as its sole member. */
function generalChannelStatements(db: D1Database, wsId: string, userId: string, now: number) {
  const channelId = crypto.randomUUID();
  return [
    db
      .prepare(
        `INSERT INTO workspace_channels (id, workspace_id, slug, name, created_by_user_id, created_at, updated_at)
         VALUES (?1, ?2, 'general', 'general', ?3, ?4, ?4)`
      )
      .bind(channelId, wsId, userId, now),
    db
      .prepare(
        `INSERT INTO workspace_channel_members (id, channel_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4)`
      )
      .bind(crypto.randomUUID(), channelId, userId, now),
  ];
}

/** Creates user + personal org/workspace + memberships + general channel + mapping in one transaction. */
async function createUserWithPersonalWorkspace(
  db: D1Database,
  webUserId: string,
  email: string,
  name: string | null,
  now: number
): Promise<{ d1UserId: string; workspaceId: string }> {
  const userId = crypto.randomUUID();
  const orgId = crypto.randomUUID();
  const wsId = crypto.randomUUID();

  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, email, email_verified_at, name, image_url, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?5)`
      )
      .bind(userId, email, now, name, now),
    db
      .prepare(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)`)
      .bind(orgId, 'Personal', personalOrgSlug(), now),
    db
      .prepare(
        `INSERT INTO organization_members (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)`
      )
      .bind(crypto.randomUUID(), orgId, userId, now),
    db
      .prepare(
        `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, ?2, 'Personal', 'personal', ?3, ?3)`
      )
      .bind(wsId, orgId, now),
    db
      .prepare(
        `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)`
      )
      .bind(crypto.randomUUID(), wsId, userId, now),
    ...generalChannelStatements(db, wsId, userId, now),
    db
      .prepare(`INSERT OR REPLACE INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES (?1, ?2, ?3)`)
      .bind(webUserId, userId, now),
  ]);
  return { d1UserId: userId, workspaceId: wsId };
}

/**
 * Existing user without any workspace membership. Tolerates leftovers from earlier partial
 * bootstraps: reuses an org the user owns (and its workspace, if any) instead of re-inserting.
 */
async function bootstrapWorkspaceForUser(
  db: D1Database,
  d1UserId: string,
  now: number
): Promise<{ d1UserId: string; workspaceId: string }> {
  const ownedOrg = await db
    .prepare(
      `SELECT organization_id FROM organization_members
       WHERE user_id = ?1 AND role = 'owner' ORDER BY created_at LIMIT 1`
    )
    .bind(d1UserId)
    .first<{ organization_id: string }>();

  if (ownedOrg) {
    const existingWs = await db
      .prepare(`SELECT id FROM workspaces WHERE organization_id = ?1 ORDER BY created_at LIMIT 1`)
      .bind(ownedOrg.organization_id)
      .first<{ id: string }>();
    const wsId = existingWs?.id ?? crypto.randomUUID();
    await db.batch([
      ...(existingWs
        ? []
        : [
            db
              .prepare(
                `INSERT OR IGNORE INTO workspaces (id, organization_id, name, slug, created_at, updated_at)
                 VALUES (?1, ?2, 'Personal', 'personal', ?3, ?3)`
              )
              .bind(wsId, ownedOrg.organization_id, now),
          ]),
      db
        .prepare(
          `INSERT OR IGNORE INTO workspace_members (id, workspace_id, user_id, role, created_at)
           SELECT ?1, w.id, ?3, 'owner', ?4 FROM workspaces w
           WHERE w.organization_id = ?2 ORDER BY w.created_at LIMIT 1`
        )
        .bind(crypto.randomUUID(), ownedOrg.organization_id, d1UserId, now),
    ]);
    const ws = await firstWorkspaceForUser(db, d1UserId);
    if (!ws) {
      throw new Error('Failed to bootstrap workspace membership');
    }
    try {
      await ensureDefaultGeneralChannel(db, ws, now, d1UserId);
    } catch (err) {
      console.error('[ensure-d1-user] default channel failed', err);
    }
    return { d1UserId, workspaceId: ws };
  }

  const orgId = crypto.randomUUID();
  const wsId = crypto.randomUUID();
  await db.batch([
    db
      .prepare(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)`)
      .bind(orgId, 'Personal', personalOrgSlug(), now),
    db
      .prepare(
        `INSERT INTO organization_members (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)`
      )
      .bind(crypto.randomUUID(), orgId, d1UserId, now),
    db
      .prepare(
        `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, ?2, 'Personal', 'personal', ?3, ?3)`
      )
      .bind(wsId, orgId, now),
    db
      .prepare(
        `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)`
      )
      .bind(crypto.randomUUID(), wsId, d1UserId, now),
    ...generalChannelStatements(db, wsId, d1UserId, now),
  ]);
  return { d1UserId, workspaceId: wsId };
}
