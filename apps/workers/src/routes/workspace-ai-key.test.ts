import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPENROUTER_KEY_REJECTED_CODE,
  OPENROUTER_KEY_REJECTED_MESSAGE,
  OPENROUTER_KEY_UNAVAILABLE_MESSAGE,
} from '@paper/shared';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { internalRoutes } from './internal';
import {
  isOpenRouterKeyRejectedError,
  resolveOpenRouterKey,
  storeWorkspaceOpenRouterKey,
  throwIfWorkspaceKeyRejected,
  type OpenRouterCredential,
} from '../lib/workspace-ai-key';
import { runAgentTurnLoop } from '../agent/loop/runTurnLoop';
import { insertUserMessage } from '../agent/store';
import { fetchStreamEventsSince } from '../agent/recovery/replay';
import type { PaperBindings } from '../types';

/**
 * Workspace OpenRouter keys against a real D1 with every migration applied. `ws_1` has an owner, an
 * admin and a member; `web_out` belongs to no workspace. OpenRouter is a fetch stub.
 */
const SECRET = 'test-internal-secret';
const T0 = 1_765_000_000;
const PLATFORM_KEY = 'sk-or-v1-platform-key-000000000000000000000000';
const WS_KEY = 'sk-or-v1-workspace-key-1111111111111111111111abcd';
const ENCRYPTION_SECRET = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
const OTHER_ENCRYPTION_SECRET = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => 200 - i)));

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

/** OpenRouter + jobs stub; everything else (Miniflare's own traffic) goes to the real fetch. */
const realFetch = globalThis.fetch;
type Handler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;
let openRouter: Handler;
const calls: Array<{ url: string; auth: string | null; body: string | null }> = [];

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function run(sql: string, ...binds: unknown[]): Promise<void> {
  await db.prepare(sql).bind(...binds).run();
}

beforeEach(async () => {
  env = {
    DB: db,
    PAPER_INTERNAL_SECRET: SECRET,
    PAPER_BYOK_ENCRYPTION_KEY: ENCRYPTION_SECRET,
    OPENROUTER_API_KEY: PLATFORM_KEY,
  } as unknown as PaperBindings;
  calls.length = 0;
  openRouter = () => Response.json({ data: { label: 'k', limit: null, limit_remaining: null, usage: 0 } });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://openrouter.ai/') || url.startsWith('https://jobs.test/')) {
      const headers = new Headers(init?.headers);
      calls.push({ url, auth: headers.get('Authorization'), body: typeof init?.body === 'string' ? init.body : null });
      return openRouter(url, init);
    }
    return realFetch(input, init);
  });

  for (const t of [
    'workspace_ai_keys',
    'agent_stream_events',
    'agent_messages',
    'agent_threads',
    'recording_transcript_segments',
    'recordings',
    'web_user_map',
    'workspace_members',
    'workspaces',
    'organizations',
    'users',
  ]) {
    await run(`DELETE FROM ${t}`);
  }
  for (const id of ['u_owner', 'u_admin', 'u_member', 'u_out']) {
    await run(`INSERT INTO users (id, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)`, id, `${id}@example.com`, T0);
    await run(`INSERT INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES (?1, ?2, ?3)`, `web_${id.slice(2)}`, id, T0);
  }
  for (const ws of ['ws_1', 'ws_2']) {
    await run(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?1, ?1, ?1, ?2, ?2)`, `org_${ws}`, T0);
    await run(
      `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?1, ?1, ?3, ?3)`,
      ws,
      `org_${ws}`,
      T0
    );
  }
  for (const [user, role] of [
    ['u_owner', 'owner'],
    ['u_admin', 'admin'],
    ['u_member', 'member'],
  ] as const) {
    await run(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, 'ws_1', ?2, ?3, ?4)`,
      `ws_1:${user}`,
      user,
      role,
      T0
    );
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function call(path: string, body: unknown, headers: Record<string, string> = { 'X-Paper-Internal': SECRET }): Promise<Response> {
  return Promise.resolve(
    internalRoutes.request(
      path,
      { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) },
      env
    )
  );
}

async function storeKey(workspaceId = 'ws_1', apiKey = WS_KEY): Promise<void> {
  await storeWorkspaceOpenRouterKey(env, { workspaceId, apiKey, userId: 'u_owner', verifiedAt: T0 });
}

describe('internal route auth', () => {
  it('requires PAPER_INTERNAL_SECRET on the jobs resolve route', async () => {
    await storeKey();
    const none = await call('/workspace/ai-key/resolve', { workspaceId: 'ws_1' }, {});
    expect(none.status).toBe(401);
    const wrong = await call('/workspace/ai-key/resolve', { workspaceId: 'ws_1' }, { 'X-Paper-Internal': 'nope' });
    expect(wrong.status).toBe(401);
    expect(JSON.stringify(await wrong.json())).not.toContain(WS_KEY);

    env = { ...env, PAPER_INTERNAL_SECRET: undefined } as PaperBindings;
    const unconfigured = await call('/workspace/ai-key/resolve', { workspaceId: 'ws_1' }, { 'X-Paper-Internal': '' });
    expect(unconfigured.status).toBe(503);
  });

  it('requires it on the web routes too', async () => {
    for (const path of ['/workspace/ai-key/status', '/workspace/ai-key/set', '/workspace/ai-key/remove']) {
      const res = await call(path, { webUserId: 'web_owner', workspaceId: 'ws_1', apiKey: WS_KEY }, {});
      expect(res.status).toBe(401);
    }
    expect(calls).toHaveLength(0);
  });

  it('answers jobs with the workspace key, the platform marker, or a refusal (no store)', async () => {
    const platform = await call('/workspace/ai-key/resolve', { workspaceId: 'ws_1' });
    expect(platform.status).toBe(200);
    expect(await platform.json()).toEqual({ source: 'platform' });

    await storeKey();
    const own = await call('/workspace/ai-key/resolve', { workspaceId: 'ws_1' });
    expect(own.headers.get('Cache-Control')).toBe('no-store');
    expect(await own.json()).toEqual({ source: 'workspace', apiKey: WS_KEY });

    env = { ...env, PAPER_BYOK_ENCRYPTION_KEY: undefined } as PaperBindings;
    const unreadable = await call('/workspace/ai-key/resolve', { workspaceId: 'ws_1' });
    expect(unreadable.status).toBe(409);
    expect(await unreadable.json()).toMatchObject({ code: 'openrouter_key_unavailable' });
  });
});

describe('Paper Cloud (PAPER_BILLING_REQUIRED): every workspace brings its own key', () => {
  it('refuses AI work for a workspace without a key instead of using the platform key', async () => {
    env = { ...env, PAPER_BILLING_REQUIRED: 'true' } as PaperBindings;
    expect(await resolveOpenRouterKey(env, 'ws_1')).toMatchObject({ ok: false, code: 'openrouter_key_required' });

    const jobs = await call('/workspace/ai-key/resolve', { workspaceId: 'ws_1' });
    expect(jobs.status).toBe(409);
    expect(await jobs.json()).toMatchObject({ code: 'openrouter_key_required' });

    await storeKey();
    expect(await resolveOpenRouterKey(env, 'ws_1')).toMatchObject({ ok: true, credential: { source: 'workspace' } });
  });

  it('refuses Regenerate without a key, before wiping the transcript', async () => {
    env = { ...env, PAPER_BILLING_REQUIRED: 'true' } as PaperBindings;
    await run(
      `INSERT INTO recordings (id, workspace_id, user_id, title, capture_mode, status, r2_prefix, expected_parts, created_at, updated_at, ai_summary_markdown)
       VALUES ('rec_regen', 'ws_1', 'u_owner', 'Standup', 'audio', 'ready', 'recordings/rec_regen', 1, ?1, ?1, '## General summary\nWe shipped.')`,
      T0
    );
    const res = await call('/recording/requeue-stt', { webUserId: 'web_owner', workspaceId: 'ws_1', recordingId: 'rec_regen' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'openrouter_key_required' });
    const row = await db
      .prepare('SELECT status, ai_summary_markdown FROM recordings WHERE id = ?1')
      .bind('rec_regen')
      .first<{ status: string; ai_summary_markdown: string | null }>();
    expect(row).toEqual({ status: 'ready', ai_summary_markdown: '## General summary\nWe shipped.' });
  });

  it('tells the settings page the key is required', async () => {
    env = { ...env, PAPER_BILLING_REQUIRED: 'true' } as PaperBindings;
    const res = await call('/workspace/ai-key/status', { webUserId: 'web_owner', workspaceId: 'ws_1' });
    expect(await res.json()).toMatchObject({ set: false, required: true });
  });
});

describe('key resolution (workspace key vs platform key, no fallback)', () => {
  it('uses the platform key for a workspace without its own key', async () => {
    expect(await resolveOpenRouterKey(env, 'ws_1')).toEqual({
      ok: true,
      credential: { apiKey: PLATFORM_KEY, source: 'platform', workspaceId: 'ws_1' },
    });
  });

  it("uses the workspace's own key when it has one, and only for that workspace", async () => {
    await storeKey('ws_1');
    expect(await resolveOpenRouterKey(env, 'ws_1')).toEqual({
      ok: true,
      credential: { apiKey: WS_KEY, source: 'workspace', workspaceId: 'ws_1' },
    });
    expect(await resolveOpenRouterKey(env, 'ws_2')).toMatchObject({ ok: true, credential: { source: 'platform' } });
  });

  it('works without a platform key for a workspace with its own key', async () => {
    await storeKey();
    env = { ...env, OPENROUTER_API_KEY: undefined } as PaperBindings;
    expect(await resolveOpenRouterKey(env, 'ws_1')).toMatchObject({ ok: true, credential: { source: 'workspace' } });
    expect(await resolveOpenRouterKey(env, 'ws_2')).toMatchObject({ ok: false, code: 'platform_key_missing' });
  });

  it('never falls back to the platform key when the workspace key cannot be decrypted', async () => {
    await storeKey();
    env = { ...env, PAPER_BYOK_ENCRYPTION_KEY: undefined } as PaperBindings;
    expect(await resolveOpenRouterKey(env, 'ws_1')).toEqual({
      ok: false,
      code: 'openrouter_key_unavailable',
      message: OPENROUTER_KEY_UNAVAILABLE_MESSAGE,
    });
    env = { ...env, PAPER_BYOK_ENCRYPTION_KEY: OTHER_ENCRYPTION_SECRET } as PaperBindings;
    expect(await resolveOpenRouterKey(env, 'ws_1')).toMatchObject({ ok: false, code: 'openrouter_key_unavailable' });
  });

  it('does not read a ciphertext copied onto another workspace', async () => {
    await storeKey('ws_1');
    await run(
      `INSERT INTO workspace_ai_keys (workspace_id, key_ciphertext, key_last4, created_at, updated_at)
       SELECT 'ws_2', key_ciphertext, key_last4, created_at, updated_at FROM workspace_ai_keys WHERE workspace_id = 'ws_1'`
    );
    expect(await resolveOpenRouterKey(env, 'ws_2')).toMatchObject({ ok: false, code: 'openrouter_key_unavailable' });
  });

  it('treats 401/402/403 as a rejected workspace key, but leaves platform-key and moderation errors alone', async () => {
    const ws: OpenRouterCredential = { apiKey: WS_KEY, source: 'workspace', workspaceId: 'ws_1' };
    const platform: OpenRouterCredential = { apiKey: PLATFORM_KEY, source: 'platform', workspaceId: 'ws_1' };
    for (const status of [401, 402, 403]) {
      const err = await throwIfWorkspaceKeyRejected(ws, new Response('{"error":{"message":"no"}}', { status })).catch((e: unknown) => e);
      expect(isOpenRouterKeyRejectedError(err)).toBe(true);
      await expect(throwIfWorkspaceKeyRejected(platform, new Response('x', { status }))).resolves.toBeUndefined();
    }
    const moderation = new Response('{"error":{"message":"Input was flagged by moderation"}}', { status: 403 });
    await expect(throwIfWorkspaceKeyRejected(ws, moderation)).resolves.toBeUndefined();
    await expect(throwIfWorkspaceKeyRejected(ws, new Response('busy', { status: 429 }))).resolves.toBeUndefined();
  });
});

describe('set / status / remove', () => {
  const owner = { webUserId: 'web_owner', workspaceId: 'ws_1' };

  it('lets an admin save a verified key and returns only masked status', async () => {
    const res = await call('/workspace/ai-key/set', { webUserId: 'web_admin', workspaceId: 'ws_1', apiKey: `  ${WS_KEY}\n` });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(WS_KEY);
    const status = JSON.parse(text) as Record<string, unknown>;
    expect(status).toMatchObject({ available: true, set: true, last4: 'abcd', canEdit: true });
    expect(Object.keys(status).sort()).toEqual(['addedAt', 'available', 'canEdit', 'last4', 'required', 'set', 'verifiedAt']);
    expect(typeof status.addedAt).toBe('number');
    expect(typeof status.verifiedAt).toBe('number');

    // Verified with the customer's key against OpenRouter's key endpoint.
    expect(calls).toEqual([{ url: 'https://openrouter.ai/api/v1/key', auth: `Bearer ${WS_KEY}`, body: null }]);
    const row = await db.prepare(`SELECT key_ciphertext, key_last4 FROM workspace_ai_keys WHERE workspace_id = 'ws_1'`).first<{
      key_ciphertext: string;
      key_last4: string;
    }>();
    expect(row?.key_ciphertext.startsWith('v1.')).toBe(true);
    expect(row?.key_ciphertext).not.toContain(WS_KEY);
    expect(await resolveOpenRouterKey(env, 'ws_1')).toMatchObject({ ok: true, credential: { apiKey: WS_KEY } });
  });

  it('shows members the masked status but refuses their edits; refuses non-members entirely', async () => {
    await storeKey();
    const st = await call('/workspace/ai-key/status', { webUserId: 'web_member', workspaceId: 'ws_1' });
    const text = await st.text();
    expect(text).not.toContain(WS_KEY);
    expect(JSON.parse(text)).toMatchObject({ set: true, last4: 'abcd', canEdit: false, available: true });

    expect((await call('/workspace/ai-key/set', { webUserId: 'web_member', workspaceId: 'ws_1', apiKey: WS_KEY })).status).toBe(403);
    expect((await call('/workspace/ai-key/remove', { webUserId: 'web_member', workspaceId: 'ws_1' })).status).toBe(403);
    expect((await call('/workspace/ai-key/status', { webUserId: 'web_out', workspaceId: 'ws_1' })).status).toBe(403);
    expect((await call('/workspace/ai-key/set', { webUserId: 'web_out', workspaceId: 'ws_1', apiKey: WS_KEY })).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('rejects keys OpenRouter refuses, with a clear message, and stores nothing', async () => {
    openRouter = () => Response.json({ error: { code: 401, message: 'No auth credentials found' } }, { status: 401 });
    const bad = await call('/workspace/ai-key/set', { ...owner, apiKey: WS_KEY });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/OpenRouter rejected this key/);

    openRouter = () => Response.json({ data: { limit: 10, limit_remaining: 0 } });
    const spent = await call('/workspace/ai-key/set', { ...owner, apiKey: WS_KEY });
    expect(spent.status).toBe(400);
    expect(((await spent.json()) as { error: string }).error).toMatch(/credit limit/);

    openRouter = () => new Response('upstream', { status: 503 });
    expect((await call('/workspace/ai-key/set', { ...owner, apiKey: WS_KEY })).status).toBe(502);

    const calledBefore = calls.length;
    const malformed = await call('/workspace/ai-key/set', { ...owner, apiKey: 'sk-or v1 short' });
    expect(malformed.status).toBe(400);
    expect(calls.length).toBe(calledBefore);

    const row = await db.prepare(`SELECT 1 FROM workspace_ai_keys WHERE workspace_id = 'ws_1'`).first();
    expect(row).toBeNull();
  });

  it('reports itself unavailable without PAPER_BYOK_ENCRYPTION_KEY instead of storing plaintext', async () => {
    env = { ...env, PAPER_BYOK_ENCRYPTION_KEY: undefined } as PaperBindings;
    const st = (await (await call('/workspace/ai-key/status', owner)).json()) as { available: boolean; set: boolean };
    expect(st).toMatchObject({ available: false, set: false });
    const res = await call('/workspace/ai-key/set', { ...owner, apiKey: WS_KEY });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'byok_unavailable' });
    expect(calls).toHaveLength(0);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM workspace_ai_keys').first<{ n: number }>()).toEqual({ n: 0 });
  });

  it('lets the owner remove the key (even when it cannot be decrypted) and tells jobs to drop their cache', async () => {
    await storeKey();
    env = { ...env, PAPER_BYOK_ENCRYPTION_KEY: undefined, PAPER_ENQUEUE_BASE_URL: 'https://jobs.test' } as PaperBindings;
    const res = await call('/workspace/ai-key/remove', owner);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ set: false, last4: null, canEdit: true });
    expect(await resolveOpenRouterKey(env, 'ws_1')).toMatchObject({ ok: true, credential: { source: 'platform' } });
    expect(calls).toEqual([{ url: 'https://jobs.test/byok/invalidate', auth: null, body: JSON.stringify({ workspaceId: 'ws_1' }) }]);
  });

  it('replaces an existing key and notifies jobs', async () => {
    await storeKey();
    env = { ...env, PAPER_ENQUEUE_BASE_URL: 'https://jobs.test' } as PaperBindings;
    const next = 'sk-or-v1-replacement-key-22222222222222222222wxyz';
    const res = await call('/workspace/ai-key/set', { ...owner, apiKey: next });
    expect(await res.json()).toMatchObject({ set: true, last4: 'wxyz' });
    expect(calls.map((c) => c.url)).toEqual(['https://openrouter.ai/api/v1/key', 'https://jobs.test/byok/invalidate']);
    expect(await resolveOpenRouterKey(env, 'ws_1')).toMatchObject({ ok: true, credential: { apiKey: next } });
  });
});

describe('AI calls bill the workspace key', () => {
  async function seedThread(): Promise<string> {
    await run(
      `INSERT INTO agent_threads (id, workspace_id, created_by_user_id, title, status, continuation_revision, created_at, updated_at)
       VALUES ('th_1', 'ws_1', 'u_owner', 'Chat', 'idle', 0, ?1, ?1)`,
      T0
    );
    await insertUserMessage(db, 'th_1', { text: 'What did we decide?' }, undefined, T0);
    return 'th_1';
  }

  it('Ask Paper sends the workspace key and stops with a clear reason when OpenRouter refuses it', async () => {
    await storeKey();
    const threadId = await seedThread();
    openRouter = () => Response.json({ error: { code: 402, message: 'Insufficient credits' } }, { status: 402 });
    const resolved = await resolveOpenRouterKey(env, 'ws_1');
    if (!resolved.ok) throw new Error('expected a key');
    const result = await runAgentTurnLoop({
      ctx: {
        env,
        db,
        workspaceId: 'ws_1',
        d1UserId: 'u_owner',
        threadId,
        depth: 0,
        parentThreadId: null,
        continuationRevision: 0,
        openRouterChatModel: 'openai/gpt-4o-mini',
        openRouterKey: resolved.credential,
      },
      sseWriter: null,
    });
    expect(result).toEqual({ ok: false, recoverable: false, error: OPENROUTER_KEY_REJECTED_MESSAGE });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: 'https://openrouter.ai/api/v1/chat/completions', auth: `Bearer ${WS_KEY}` });
    const events = (await fetchStreamEventsSince(db, threadId, 0)).map((e) => e.payload);
    expect(events).toContainEqual({ kind: 'error', code: OPENROUTER_KEY_REJECTED_CODE, message: OPENROUTER_KEY_REJECTED_MESSAGE });
    const row = await db.prepare(`SELECT status, last_error FROM agent_threads WHERE id = ?1`).bind(threadId).first();
    expect(row).toEqual({ status: 'error', last_error: OPENROUTER_KEY_REJECTED_MESSAGE });
  });

  it('the message route refuses to run on the platform key when the workspace key is unreadable', async () => {
    await storeKey();
    const threadId = await seedThread();
    env = { ...env, PAPER_BYOK_ENCRYPTION_KEY: undefined } as PaperBindings;
    const res = await call(`/agent/threads/${threadId}/messages`, { webUserId: 'web_owner', workspaceId: 'ws_1', text: 'Hi again' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: OPENROUTER_KEY_UNAVAILABLE_MESSAGE, code: 'openrouter_key_unavailable' });
    expect(calls).toHaveLength(0);
  });

  it('translation uses the recording workspace key and reports a refused key', async () => {
    await storeKey();
    await run(
      `INSERT INTO recordings (id, workspace_id, user_id, title, capture_mode, status, created_at, updated_at, ai_summary_markdown)
       VALUES ('rec_1', 'ws_1', 'u_owner', 'Standup', 'audio', 'ready', ?1, ?1, '## General summary\nWe shipped.')`,
      T0
    );
    openRouter = () => new Response('{"error":{"code":401,"message":"User not found."}}', { status: 401 });
    const res = await call('/recording/translate-locale', {
      webUserId: 'web_owner',
      workspaceId: 'ws_1',
      recordingId: 'rec_1',
      languageId: 'es',
    });
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ ok: false, error: OPENROUTER_KEY_REJECTED_MESSAGE });
    expect(calls.every((c) => c.auth === `Bearer ${WS_KEY}`)).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
  });
});
