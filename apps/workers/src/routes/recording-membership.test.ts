import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { internalRoutes } from './internal';
import type { PaperBindings } from '../types';

/**
 * Recordings belong to the workspace: once an admin removes a member, that member loses the
 * workspace's recordings, their own included, and can no longer spend its OpenRouter key.
 * `ws_a`: owner `u_admin`, members `u_rec` (recorded `rec_1`) and `u_mate`. Real D1; jobs and
 * OpenRouter are fetch stubs.
 */
const SECRET = 'test-internal-secret';
const T0 = 1_765_000_000;

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

const realFetch = globalThis.fetch;
const calls: string[] = [];

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function run(sql: string, ...binds: unknown[]): Promise<void> {
  await db
    .prepare(sql)
    .bind(...binds)
    .run();
}

const translated = JSON.stringify({ title: 'Reunión', summaryMarkdown: '## Resumen\nLo enviamos.', segmentTexts: [] });

beforeEach(async () => {
  env = {
    DB: db,
    // Only checked for presence by the media routes (no part rows exist, so R2 is never read).
    AUDIO_BUCKET: {} as R2Bucket,
    PAPER_INTERNAL_SECRET: SECRET,
    PAPER_ENQUEUE_BASE_URL: 'https://jobs.test',
    OPENROUTER_API_KEY: 'sk-or-v1-platform-key-000000000000000000000000',
  } as unknown as PaperBindings;
  calls.length = 0;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://jobs.test/')) {
      calls.push(url);
      return new Response(null, { status: 202 });
    }
    if (url.startsWith('https://openrouter.ai/')) {
      calls.push(url);
      return Response.json({ choices: [{ message: { content: translated } }] });
    }
    return realFetch(input, init);
  });

  for (const t of [
    'recording_language_variants',
    'recording_participant_invites',
    'recording_shares',
    'recordings',
    'web_user_map',
    'workspace_members',
    'workspaces',
    'organizations',
    'users',
  ]) {
    await run(`DELETE FROM ${t}`);
  }
  for (const id of ['u_admin', 'u_rec', 'u_mate']) {
    await run(`INSERT INTO users (id, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)`, id, `${id}@example.com`, T0);
    await run(`INSERT INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES (?1, ?2, ?3)`, `web_${id}`, id, T0);
  }
  await run(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('org_a', 'org_a', 'org_a', ?1, ?1)`, T0);
  await run(
    `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES ('ws_a', 'org_a', 'ws_a', 'ws_a', ?1, ?1)`,
    T0
  );
  for (const [user, role] of [
    ['u_admin', 'owner'],
    ['u_rec', 'member'],
    ['u_mate', 'member'],
  ] as const) {
    await run(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, 'ws_a', ?2, ?3, ?4)`,
      `ws_a:${user}`,
      user,
      role,
      T0
    );
  }
  await run(
    `INSERT INTO recordings (id, workspace_id, user_id, title, capture_mode, status, r2_prefix, expected_parts, uploaded_parts,
       started_at, ended_at, created_at, updated_at, transcript_markdown, ai_summary_markdown)
     VALUES ('rec_1', 'ws_a', 'u_rec', 'Standup', 'audio', 'ready', 'ws_a/rec_1', 1, 1, ?1, ?2, ?1, ?2, 'We shipped.', '## Summary\nWe shipped.')`,
    T0,
    T0 + 600
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function call(path: string, body: unknown): Promise<Response> {
  return Promise.resolve(
    internalRoutes.request(
      path,
      {
        method: 'POST',
        headers: { 'X-Paper-Internal': SECRET, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      env
    )
  );
}

const asRecorder = { webUserId: 'web_u_rec', workspaceId: 'ws_a' };
const onRec1 = { ...asRecorder, recordingId: 'rec_1' };

async function removeRecorder(): Promise<void> {
  const res = await call('/workspace/remove-member', { webUserId: 'web_u_admin', workspaceId: 'ws_a', targetUserId: 'u_rec' });
  expect(res.status).toBe(200);
}

async function listMine(webUserId = 'web_u_rec') {
  const res = await call('/recording/list', { webUserId, workspaceId: 'ws_a', scope: 'mine' });
  expect(res.status).toBe(200);
  return (await res.json()) as { recordings: Array<{ id: string }>; totalCount: number };
}

async function rec1() {
  return db
    .prepare(`SELECT status, title, summary_markdown, transcript_markdown, ui_language_id FROM recordings WHERE id = 'rec_1'`)
    .first();
}

describe('a current member', () => {
  it('lists, opens, regenerates and translates their own recording', async () => {
    const mine = await listMine();
    expect(mine.recordings.map((r) => r.id)).toEqual(['rec_1']);
    expect(mine.totalCount).toBe(1);

    const lookup = await call('/recording/lookup', onRec1);
    expect(lookup.status).toBe(200);
    expect(await lookup.json()).toMatchObject({ id: 'rec_1', canMutateRecording: true, viewerIsWorkspaceMember: true });
    // Past the access check: the part simply does not exist.
    expect(await (await call('/recording/part', { ...onRec1, partIndex: 0 })).json()).toEqual({ error: 'Part not found' });

    const translate = await call('/recording/translate-locale', { ...onRec1, languageId: 'es' });
    expect(translate.status).toBe(200);
    expect(calls).toEqual(['https://openrouter.ai/api/v1/chat/completions']);

    const requeue = await call('/recording/requeue-stt', onRec1);
    expect(requeue.status).toBe(200);
    expect(calls).toContain('https://jobs.test/enqueue');
    expect(await rec1()).toMatchObject({ status: 'processing', transcript_markdown: null });
  });
});

describe('a removed member', () => {
  it('cannot regenerate or translate their old recording (no workspace key spent)', async () => {
    await removeRecorder();
    const before = await rec1();

    const requeue = await call('/recording/requeue-stt', onRec1);
    expect(requeue.status).toBe(404);
    const translate = await call('/recording/translate-locale', { ...onRec1, languageId: 'es' });
    expect(translate.status).toBe(404);

    expect(calls).toEqual([]);
    expect(await rec1()).toEqual(before);
    expect(await db.prepare(`SELECT COUNT(*) AS n FROM recording_language_variants`).first()).toEqual({ n: 0 });
  });

  it('no longer sees the recording in their list or opens it', async () => {
    await removeRecorder();
    expect(await listMine()).toEqual({ recordings: [], nextCursor: null, totalCount: 0 });
    expect((await call('/recording/lookup', onRec1)).status).toBe(404);
    const part = await call('/recording/part', { ...onRec1, partIndex: 0 });
    expect(part.status).toBe(404);
    expect(await part.json()).toEqual({ error: 'Not found' });
    expect((await call('/recording/list-shares', onRec1)).status).toBe(404);
  });

  it('cannot edit, share, relabel or delete it', async () => {
    await removeRecorder();
    const before = await rec1();
    expect((await call('/recording/update-title', { ...onRec1, title: 'Mine now' })).status).toBe(404);
    expect((await call('/recording/update-summary', { ...onRec1, summaryMarkdown: '- gone' })).status).toBe(404);
    expect((await call('/recording/set-ui-language', { ...onRec1, languageId: 'es' })).status).toBe(404);
    expect((await call('/recording/share', { ...onRec1, sharedWithUserIds: ['u_mate'] })).status).toBe(404);
    expect((await call('/recording/delete', { ...asRecorder, recordingIds: ['rec_1'] })).status).toBe(404);
    expect(await rec1()).toEqual(before);
    expect(await db.prepare(`SELECT COUNT(*) AS n FROM recording_shares`).first()).toEqual({ n: 0 });
  });

  it('gets everything back when added to the workspace again', async () => {
    await removeRecorder();
    await run(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES ('ws_a:u_rec', 'ws_a', 'u_rec', 'member', ?1)`,
      T0
    );
    expect((await listMine()).recordings.map((r) => r.id)).toEqual(['rec_1']);
    expect((await call('/recording/update-title', { ...onRec1, title: 'Standup notes' })).status).toBe(200);
  });

  it('does not take the recording away from a teammate it was shared with', async () => {
    expect((await call('/recording/share', { ...onRec1, sharedWithUserIds: ['u_mate'] })).status).toBe(200);
    await removeRecorder();
    const lookup = await call('/recording/lookup', { webUserId: 'web_u_mate', workspaceId: 'ws_a', recordingId: 'rec_1' });
    expect(lookup.status).toBe(200);
    expect(await lookup.json()).toMatchObject({ id: 'rec_1', canMutateRecording: false });
  });
});
