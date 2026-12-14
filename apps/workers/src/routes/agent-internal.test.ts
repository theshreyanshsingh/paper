import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { internalRoutes } from './internal';
import { checkRecordingAttachable } from '../agent/thread-recordings';
import { insertAssistantJson, insertUserMessage } from '../agent/store';
import { loadOpenAiMessagesForModel } from '../agent/hydrate-chat-messages';
import { listWorkspaceRecordingsOnUtcDay } from '../agent/recording-queries';
import type { PaperBindings } from '../types';

/**
 * Agent thread routes against a real D1 with all migrations. Viewer `u_viewer` (web user `web_viewer`):
 * - `ws_personal`: their own workspace (first membership). `ws_team`: a team they joined.
 * - `ws_host`: a workspace they are not in, whose recording `rec_shared` was shared with them.
 */
const SECRET = 'test-internal-secret';
const T0 = 1_765_000_000;
const DAY = new Date(T0 * 1000).toISOString().slice(0, 10);

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
  env = { DB: db, PAPER_INTERNAL_SECRET: SECRET } as unknown as PaperBindings;
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function run(sql: string, ...binds: unknown[]): Promise<void> {
  await db.prepare(sql).bind(...binds).run();
}

beforeEach(async () => {
  for (const t of ['agent_threads', 'recording_shares', 'recordings', 'web_user_map', 'workspace_members', 'workspaces', 'organizations', 'users']) {
    await run(`DELETE FROM ${t}`);
  }
  for (const [id, email] of [
    ['u_viewer', 'viewer@example.com'],
    ['u_owner', 'owner@example.com'],
    ['u_mate', 'mate@example.com'],
  ]) {
    await run(`INSERT INTO users (id, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)`, id, email, T0);
  }
  for (const ws of ['ws_personal', 'ws_team', 'ws_host']) {
    await run(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?1, ?1, ?1, ?2, ?2)`, `org_${ws}`, T0);
    await run(
      `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?1, ?1, ?3, ?3)`,
      ws,
      `org_${ws}`,
      T0
    );
  }
  for (const [ws, user, at] of [
    ['ws_personal', 'u_viewer', T0],
    ['ws_team', 'u_viewer', T0 + 10],
    ['ws_team', 'u_mate', T0],
    ['ws_host', 'u_owner', T0],
  ] as const) {
    await run(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'member', ?4)`,
      `${ws}:${user}`,
      ws,
      user,
      at
    );
  }
  await run(`INSERT INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES ('web_viewer', 'u_viewer', ?1)`, T0);

  for (const [id, ws, owner, title, transcript] of [
    ['rec_shared', 'ws_host', 'u_owner', 'Host sync', 'SHARED-TRANSCRIPT-BODY'],
    ['rec_host_private', 'ws_host', 'u_owner', 'Host private', 'PRIVATE-TRANSCRIPT-BODY'],
    ['rec_team', 'ws_team', 'u_mate', 'Team standup', 'TEAM-TRANSCRIPT-BODY'],
    ['rec_personal', 'ws_personal', 'u_viewer', 'My notes', 'PERSONAL-TRANSCRIPT-BODY'],
  ]) {
    await run(
      `INSERT INTO recordings (id, workspace_id, user_id, title, capture_mode, status, started_at, created_at, updated_at, transcript_markdown)
       VALUES (?1, ?2, ?3, ?4, 'audio', 'ready', ?5, ?5, ?5, ?6)`,
      id,
      ws,
      owner,
      title,
      T0,
      transcript
    );
  }
  await run(
    `INSERT INTO recording_shares (id, recording_id, workspace_id, shared_with_user_id, created_at)
     VALUES ('sh1', 'rec_shared', 'ws_host', 'u_viewer', ?1), ('sh2', 'rec_team', 'ws_team', 'u_viewer', ?1)`,
    T0
  );

  for (const [id, ws, by, parent, status, updated] of [
    ['th_personal', 'ws_personal', 'u_viewer', null, 'idle', T0 + 100],
    ['th_team', 'ws_team', 'u_viewer', null, 'completed', T0 + 200],
    ['th_left', 'ws_host', 'u_viewer', null, 'idle', T0 + 300],
    ['th_mate', 'ws_team', 'u_mate', null, 'idle', T0 + 400],
    ['th_delegate', 'ws_personal', 'u_viewer', 'th_personal', 'idle', T0 + 500],
    ['th_branch', 'ws_team', 'u_viewer', null, 'running', T0 + 50],
  ] as const) {
    await run(
      `INSERT INTO agent_threads (id, workspace_id, created_by_user_id, title, status, continuation_revision, parent_thread_id, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?1, ?4, 0, ?5, ?6, ?6)`,
      id,
      ws,
      by,
      status,
      parent,
      updated
    );
  }
  const anchor = await insertAssistantJson(db, 'th_team', { text: 'Earlier answer' }, T0);
  await run(
    `INSERT INTO agent_branch_roots (child_thread_id, parent_thread_id, branch_anchor_message_id, created_at)
     VALUES ('th_branch', 'th_team', ?1, ?2)`,
    anchor.id,
    T0
  );
});

function call(method: string, path: string, body?: unknown): Promise<Response> {
  return Promise.resolve(
    internalRoutes.request(
      path,
      {
        method,
        headers: { 'X-Paper-Internal': SECRET, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      env
    )
  );
}

describe('GET /agent/threads', () => {
  it('lists the user’s own top-level threads across their workspaces, with each workspaceId', async () => {
    const res = await call('GET', '/agent/threads?webUserId=web_viewer');
    expect(res.status).toBe(200);
    const { threads } = (await res.json()) as { threads: Array<{ id: string; workspaceId: string; status: string }> };
    // Not listed: a workspace they left (th_left), a teammate's thread (th_mate), a delegate sub-thread.
    expect(threads.map((t) => [t.id, t.workspaceId])).toEqual([
      ['th_team', 'ws_team'],
      ['th_personal', 'ws_personal'],
      ['th_branch', 'ws_team'],
    ]);
  });

  it('narrows to one workspace when asked, and refuses one the user is not in', async () => {
    const res = await call('GET', '/agent/threads?webUserId=web_viewer&workspaceId=ws_team');
    const { threads } = (await res.json()) as { threads: Array<{ id: string }> };
    expect(threads.map((t) => t.id)).toEqual(['th_team', 'th_branch']);
    expect((await call('GET', '/agent/threads?webUserId=web_viewer&workspaceId=ws_host')).status).toBe(403);
  });

  it('lets a team thread from the list be renamed and deleted in its own workspace', async () => {
    const wrongWs = await call('PATCH', '/agent/threads/th_team', { webUserId: 'web_viewer', workspaceId: 'ws_personal', title: 'x' });
    expect(wrongWs.status).toBe(404);
    const renamed = await call('PATCH', '/agent/threads/th_team', { webUserId: 'web_viewer', workspaceId: 'ws_team', title: 'Renamed' });
    expect(renamed.status).toBe(200);
    const deleted = await call('DELETE', '/agent/threads/th_team?webUserId=web_viewer&workspaceId=ws_team');
    expect(deleted.status).toBe(200);
    const row = await db.prepare(`SELECT 1 FROM agent_threads WHERE id = 'th_team'`).first();
    expect(row).toBeNull();
  });
});

describe('GET /agent/threads/:tid/messages', () => {
  it('returns the thread status, for branch threads too', async () => {
    const res = await call('GET', '/agent/threads/th_branch/messages?webUserId=web_viewer&workspaceId=ws_team');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ messages: [], status: 'running' });
  });
});

describe('Ask Paper on a recording shared from another workspace', () => {
  it('allows only the narrow case: shared with a non-member, asked from their own workspace', async () => {
    const check = (threadWs: string, rec: string) => checkRecordingAttachable(db, threadWs, 'u_viewer', rec);
    expect(await check('ws_personal', 'rec_shared')).toEqual({ ok: true });
    expect(await check('ws_team', 'rec_shared')).toMatchObject({ ok: false, status: 403 });
    expect(await check('ws_personal', 'rec_host_private')).toEqual({ ok: false, status: 400, error: 'Recording not found' });
    // A member of the recording's workspace asks in a thread there instead.
    expect(await check('ws_personal', 'rec_team')).toMatchObject({ ok: false, status: 403 });
    expect(await check('ws_team', 'rec_team')).toEqual({ ok: true });
    expect(await check('ws_personal', 'rec_personal')).toEqual({ ok: true });
  });

  it('lets the message route reach the agent for the shared recording, and still refuses the rest', async () => {
    const send = (threadId: string, workspaceId: string, recordingId: string) =>
      call('POST', `/agent/threads/${threadId}/messages`, {
        webUserId: 'web_viewer',
        workspaceId,
        text: 'Summarize this meeting',
        recordingIds: [recordingId],
      });
    // Past every access check: the run itself stops only because the test has no OpenRouter key.
    const ok = await send('th_personal', 'ws_personal', 'rec_shared');
    expect(ok.status).toBe(503);
    expect(await ok.json()).toEqual({ error: 'OPENROUTER_API_KEY is not configured', code: 'platform_key_missing' });
    expect((await send('th_personal', 'ws_host', 'rec_shared')).status).toBe(403);
    expect((await send('th_team', 'ws_team', 'rec_shared')).status).toBe(403);
    expect((await send('th_personal', 'ws_personal', 'rec_host_private')).status).toBe(400);
  });

  it('shows the shared recording on the thread until the share is removed', async () => {
    await insertUserMessage(db, 'th_personal', { text: 'What was decided?', recordingIds: ['rec_shared'] }, undefined, T0);
    const path = '/agent/threads/th_personal/messages?webUserId=web_viewer&workspaceId=ws_personal';
    const before = (await (await call('GET', path)).json()) as { messages: Array<{ recordings?: unknown }> };
    expect(before.messages[0]?.recordings).toEqual([{ id: 'rec_shared', title: 'Host sync' }]);

    await run(`DELETE FROM recording_shares WHERE id = 'sh1'`);
    const after = (await (await call('GET', path)).json()) as { messages: Array<{ recordings?: unknown }> };
    expect(after.messages[0]?.recordings).toBeUndefined();
  });

  it('gives the model that transcript only, and only its stored summary in older turns', async () => {
    await insertUserMessage(db, 'th_personal', { text: 'Compare', recordingIds: ['rec_shared', 'rec_personal'] }, undefined, T0);
    for (let i = 1; i <= 3; i++) {
      await insertAssistantJson(db, 'th_personal', { text: `Answer ${i}` }, T0 + i);
      await insertUserMessage(db, 'th_personal', { text: `Follow-up ${i}` }, undefined, T0 + i);
    }
    const messages = await loadOpenAiMessagesForModel(db, env, 'ws_personal', 'u_viewer', 'th_personal');
    const firstUser = String(messages[0]?.content ?? '');
    // The agent's recording tools only see the thread's workspace, so the shared one keeps its stored
    // summary (the transcript only goes with the newest turns)…
    expect(firstUser).not.toContain('SHARED-TRANSCRIPT-BODY');
    expect(firstUser).toContain('Shared with the user from another workspace');
    // …while an older same-workspace meeting becomes a placeholder the tools can re-read.
    expect(firstUser).not.toContain('PERSONAL-TRANSCRIPT-BODY');
    expect(firstUser).toContain('Transcript omitted from this older message');

    const listed = await listWorkspaceRecordingsOnUtcDay(db, 'ws_personal', 'u_viewer', DAY);
    expect(listed.map((r) => r.id)).toEqual(['rec_personal']);
  });

  it('carries the shared recording into a branch in the same workspace only', async () => {
    const seed = (workspaceId: string) =>
      call('POST', '/agent/threads/seed-branch', {
        webUserId: 'web_viewer',
        workspaceId,
        turns: [
          { role: 'user', text: 'About this meeting', recordings: [{ id: 'rec_shared', title: 'Host sync' }] },
          { role: 'assistant', text: 'Sure.' },
        ],
      });
    expect((await seed('ws_personal')).status).toBe(200);
    const refused = await seed('ws_team');
    expect(refused.status).toBe(400);
  });

  it('tells the recording page whether the viewer is a member of the recording workspace', async () => {
    const lookup = async (workspaceId: string, recordingId: string) =>
      (await (
        await call('POST', '/recording/lookup', { webUserId: 'web_viewer', workspaceId, recordingId })
      ).json()) as { viewerIsWorkspaceMember?: boolean };
    expect((await lookup('ws_host', 'rec_shared')).viewerIsWorkspaceMember).toBe(false);
    expect((await lookup('ws_team', 'rec_team')).viewerIsWorkspaceMember).toBe(true);
  });
});
