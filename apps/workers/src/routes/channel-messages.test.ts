import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { internalRoutes } from './internal';
import type { PaperBindings } from '../types';

/**
 * Channel history pages, newest first. Timestamps are whole seconds, so `msg_b` and `msg_c` share
 * one; a page boundary between them must not skip either.
 */
const SECRET = 'test-internal-secret';
const T0 = 1_765_000_000;

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
  env = { DB: db, PAPER_INTERNAL_SECRET: SECRET } as unknown as PaperBindings;
  const seed = [
    `INSERT INTO users (id, email, created_at, updated_at) VALUES ('u_1', 'u1@example.com', ${T0}, ${T0})`,
    `INSERT INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES ('web_1', 'u_1', ${T0})`,
    `INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('org_1', 'org_1', 'org_1', ${T0}, ${T0})`,
    `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES ('ws_1', 'org_1', 'ws_1', 'ws_1', ${T0}, ${T0})`,
    `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES ('ws_1:u_1', 'ws_1', 'u_1', 'owner', ${T0})`,
    `INSERT INTO workspace_channels (id, workspace_id, slug, name, created_by_user_id, created_at, updated_at) VALUES ('ch_1', 'ws_1', 'general', 'General', 'u_1', ${T0}, ${T0})`,
    `INSERT INTO workspace_channel_members (id, channel_id, user_id, created_at) VALUES ('ch_1:u_1', 'ch_1', 'u_1', ${T0})`,
    `INSERT INTO workspace_channel_messages (id, channel_id, user_id, body, created_at) VALUES ('msg_a', 'ch_1', 'u_1', 'first', ${T0 - 5})`,
    `INSERT INTO workspace_channel_messages (id, channel_id, user_id, body, created_at) VALUES ('msg_b', 'ch_1', 'u_1', 'second', ${T0})`,
    `INSERT INTO workspace_channel_messages (id, channel_id, user_id, body, created_at) VALUES ('msg_c', 'ch_1', 'u_1', 'third', ${T0})`,
    `INSERT INTO workspace_channel_messages (id, channel_id, user_id, body, created_at) VALUES ('msg_d', 'ch_1', 'u_1', 'fourth', ${T0 + 5})`,
  ];
  for (const sql of seed) await db.prepare(sql).run();
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function page(extra: Record<string, unknown>): Promise<{ ids: string[]; hasMore: boolean }> {
  const res = await internalRoutes.request(
    '/workspace/channel-messages-list',
    {
      method: 'POST',
      headers: { 'X-Paper-Internal': SECRET, 'Content-Type': 'application/json' },
      body: JSON.stringify({ webUserId: 'web_1', workspaceId: 'ws_1', channelId: 'ch_1', limit: 2, ...extra }),
    },
    env
  );
  expect(res.status).toBe(200);
  const j = (await res.json()) as { messages: Array<{ id: string }>; hasMore: boolean };
  return { ids: j.messages.map((m) => m.id), hasMore: j.hasMore };
}

describe('POST /workspace/channel-messages-list', () => {
  it('pages on (created_at, id), so messages from the boundary second are not skipped', async () => {
    const first = await page({});
    expect(first).toEqual({ ids: ['msg_c', 'msg_d'], hasMore: true });
    // The client sends the oldest message shown (msg_c, same second as msg_b).
    const older = await page({ beforeCreatedAt: T0, beforeId: 'msg_c' });
    expect(older).toEqual({ ids: ['msg_a', 'msg_b'], hasMore: true });
    expect(await page({ beforeCreatedAt: T0 - 5, beforeId: 'msg_a' })).toEqual({ ids: [], hasMore: false });
  });

  it('still accepts a request without beforeId (strictly older seconds only)', async () => {
    expect(await page({ beforeCreatedAt: T0 })).toEqual({ ids: ['msg_a'], hasMore: false });
  });
});
