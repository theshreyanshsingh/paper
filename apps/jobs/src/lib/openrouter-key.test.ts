import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENROUTER_KEY_REJECTED_MESSAGE, OPENROUTER_KEY_UNAVAILABLE_MESSAGE } from '@paper/shared';
import { isPermanentError } from './http';
import { embedTextOpenRouter } from './openrouter-embed';
import { generateRecordingAiSummaryLlm } from './openrouter-recording-summary';
import {
  invalidateOpenRouterCredential,
  isOpenRouterKeyRejectedError,
  openRouterKeyFailureCode,
  resolveOpenRouterCredential,
  throwIfOpenRouterKeyRejected,
  useRedisForOpenRouterKeyEpochs,
  type OpenRouterCredential,
} from './openrouter-key';

const RESOLVE = 'http://worker.test/v1/internal/workspace/ai-key/resolve';
const WS_KEY = 'sk-or-v1-workspace-key';
const PLATFORM_KEY = 'sk-or-v1-platform-key';

type Call = { url: string; auth: string | null; internal: string | null; body: string | null };
let calls: Call[];
let worker: (workspaceId: string) => Response;
let openRouter: () => Response;
const env = { ...process.env };

beforeEach(() => {
  process.env.PAPER_API_BASE = 'http://worker.test';
  process.env.PAPER_INTERNAL_SECRET = 'internal-secret';
  process.env.OPENROUTER_API_KEY = PLATFORM_KEY;
  calls = [];
  worker = () => Response.json({ source: 'platform' });
  openRouter = () => Response.json({ data: [{ embedding: [0.1, 0.2] }] });
  invalidateOpenRouterCredential();
  useRedisForOpenRouterKeyEpochs(null);
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : null;
    calls.push({ url, auth: headers.get('Authorization'), internal: headers.get('X-Paper-Internal'), body });
    if (url === RESOLVE) return worker((JSON.parse(body ?? '{}') as { workspaceId: string }).workspaceId);
    return openRouter();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  useRedisForOpenRouterKeyEpochs(null);
  process.env = { ...env };
});

describe('resolveOpenRouterCredential', () => {
  it('asks the Worker with the internal secret and uses the workspace key when there is one', async () => {
    worker = (ws) => (ws === 'ws_byok' ? Response.json({ source: 'workspace', apiKey: WS_KEY }) : Response.json({ source: 'platform' }));
    expect(await resolveOpenRouterCredential('ws_byok')).toEqual({ apiKey: WS_KEY, source: 'workspace', workspaceId: 'ws_byok' });
    expect(await resolveOpenRouterCredential('ws_plain')).toEqual({
      apiKey: PLATFORM_KEY,
      source: 'platform',
      workspaceId: 'ws_plain',
    });
    expect(calls.map((c) => [c.url, c.internal, c.body])).toEqual([
      [RESOLVE, 'internal-secret', '{"workspaceId":"ws_byok"}'],
      [RESOLVE, 'internal-secret', '{"workspaceId":"ws_plain"}'],
    ]);
  });

  it('works without a platform key for a workspace with its own key; null otherwise', async () => {
    delete process.env.OPENROUTER_API_KEY;
    worker = (ws) => (ws === 'ws_byok' ? Response.json({ source: 'workspace', apiKey: WS_KEY }) : Response.json({ source: 'platform' }));
    expect(await resolveOpenRouterCredential('ws_byok')).toMatchObject({ source: 'workspace', apiKey: WS_KEY });
    expect(await resolveOpenRouterCredential('ws_plain')).toBeNull();
  });

  it('never falls back to the platform key when the workspace key cannot be read (409): permanent failure', async () => {
    worker = () => Response.json({ error: 'x', code: 'openrouter_key_unavailable' }, { status: 409 });
    const err = await resolveOpenRouterCredential('ws_byok').catch((e: unknown) => e);
    expect(isPermanentError(err)).toBe(true);
    expect(openRouterKeyFailureCode(err)).toBe('openrouter_key_unavailable');
    expect((err as Error).message).toBe(OPENROUTER_KEY_UNAVAILABLE_MESSAGE);
  });

  it('Paper Cloud: a workspace without its own key fails with the add-your-key message, not the platform key', async () => {
    worker = () => Response.json({ error: 'x', code: 'openrouter_key_required' }, { status: 409 });
    const err = await resolveOpenRouterCredential('ws_cloud').catch((e: unknown) => e);
    expect(isPermanentError(err)).toBe(true);
    expect(openRouterKeyFailureCode(err)).toBe('openrouter_key_required');
    expect((err as Error).message).toContain('Settings → AI settings');
  });

  it('never falls back when the Worker cannot answer: retryable failure, nothing cached', async () => {
    worker = () => new Response('down', { status: 503, headers: { 'Retry-After': '0' } });
    const err = await resolveOpenRouterCredential('ws_byok').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(isPermanentError(err)).toBe(false);
    expect(openRouterKeyFailureCode(err)).toBeUndefined();

    // An old Worker without the route (404) is retried too, not treated as "no key".
    worker = () => new Response('not found', { status: 404 });
    const notFound = await resolveOpenRouterCredential('ws_byok').catch((e: unknown) => e);
    expect(isPermanentError(notFound)).toBe(false);

    worker = () => Response.json({ source: 'workspace', apiKey: WS_KEY });
    expect(await resolveOpenRouterCredential('ws_byok')).toMatchObject({ source: 'workspace' });
  });

  it('caches the answer briefly and drops it when the Redis epoch changes', async () => {
    let epoch: string | null = null;
    useRedisForOpenRouterKeyEpochs({ get: async () => epoch });
    worker = () => Response.json({ source: 'workspace', apiKey: WS_KEY });
    await resolveOpenRouterCredential('ws_byok');
    await resolveOpenRouterCredential('ws_byok');
    expect(calls).toHaveLength(1);

    // Key removed in settings: the Worker bumped the epoch through the enqueue sidecar.
    epoch = '1';
    worker = () => Response.json({ source: 'platform' });
    expect(await resolveOpenRouterCredential('ws_byok')).toMatchObject({ source: 'platform', apiKey: PLATFORM_KEY });
    expect(calls).toHaveLength(2);
  });

  it('expires cached answers after a minute even without an epoch bump', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await resolveOpenRouterCredential('ws_1');
      vi.setSystemTime(Date.now() + 59_000);
      await resolveOpenRouterCredential('ws_1');
      expect(calls).toHaveLength(1);
      vi.setSystemTime(Date.now() + 2_000);
      await resolveOpenRouterCredential('ws_1');
      expect(calls).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('bypasses the cache when Redis cannot be read', async () => {
    useRedisForOpenRouterKeyEpochs({ get: async () => Promise.reject(new Error('redis down')) });
    await resolveOpenRouterCredential('ws_1');
    await resolveOpenRouterCredential('ws_1');
    expect(calls).toHaveLength(2);
  });
});

describe('workspace key rejection', () => {
  const ws: OpenRouterCredential = { apiKey: WS_KEY, source: 'workspace', workspaceId: 'ws_byok' };
  const platform: OpenRouterCredential = { apiKey: PLATFORM_KEY, source: 'platform', workspaceId: 'ws_plain' };

  it('turns 401/402/403 on a workspace key into a permanent, user-facing failure', async () => {
    for (const status of [401, 402, 403]) {
      const err = await throwIfOpenRouterKeyRejected(ws, new Response('{"error":{}}', { status })).catch((e: unknown) => e);
      expect(isOpenRouterKeyRejectedError(err)).toBe(true);
      expect(isPermanentError(err)).toBe(true);
      expect((err as Error).message).toBe(OPENROUTER_KEY_REJECTED_MESSAGE);
    }
  });

  it('leaves platform-key errors, moderation 403s and retryable statuses to the existing handling', async () => {
    await expect(throwIfOpenRouterKeyRejected(platform, new Response('', { status: 401 }))).resolves.toBeUndefined();
    await expect(
      throwIfOpenRouterKeyRejected(ws, new Response('{"error":{"message":"Your input was flagged"}}', { status: 403 }))
    ).resolves.toBeUndefined();
    await expect(throwIfOpenRouterKeyRejected(ws, new Response('', { status: 429 }))).resolves.toBeUndefined();
    await expect(throwIfOpenRouterKeyRejected(ws, new Response('', { status: 500 }))).resolves.toBeUndefined();
  });

  it('drops the cached key after a rejection so a replaced key is picked up', async () => {
    worker = () => Response.json({ source: 'workspace', apiKey: WS_KEY });
    const cred = (await resolveOpenRouterCredential('ws_byok'))!;
    await throwIfOpenRouterKeyRejected(cred, new Response('', { status: 401 })).catch(() => undefined);
    await resolveOpenRouterCredential('ws_byok');
    expect(calls.filter((c) => c.url === RESOLVE)).toHaveLength(2);
  });

  it('embeddings send the workspace key and fail permanently when it is refused', async () => {
    expect(await embedTextOpenRouter('hello', ws)).toEqual([0.1, 0.2]);
    expect(calls.at(-1)).toMatchObject({ url: 'https://openrouter.ai/api/v1/embeddings', auth: `Bearer ${WS_KEY}` });

    openRouter = () => Response.json({ error: { code: 402, message: 'Insufficient credits' } }, { status: 402 });
    const err = await embedTextOpenRouter('hello', ws).catch((e: unknown) => e);
    expect(isOpenRouterKeyRejectedError(err)).toBe(true);
  });

  it('summaries stop on a refused workspace key instead of retrying it', async () => {
    openRouter = () => new Response('{"error":{"code":401,"message":"User not found."}}', { status: 401 });
    const err = await generateRecordingAiSummaryLlm('A long enough transcript. '.repeat(20), ws).catch((e: unknown) => e);
    expect(isOpenRouterKeyRejectedError(err)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.auth).toBe(`Bearer ${WS_KEY}`);
  });
});
