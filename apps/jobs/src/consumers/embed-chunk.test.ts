import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Redis from 'ioredis';
import { processEmbedMessage } from './embed-chunk';
import { invalidateOpenRouterCredential } from '../lib/openrouter-key';

const ev = (mergeGeneration?: number) => ({
  type: 'embedding.queued' as const,
  workspaceId: 'ws-1',
  meetingId: 'rec:rec-1',
  segmentId: 'seg-1',
  segmentText: 'hello world',
  startMs: 0,
  endMs: 1_000,
  ...(mergeGeneration != null ? { mergeGeneration } : {}),
});

describe('embed generation check', () => {
  const env = { ...process.env };
  /** The Worker says "no workspace key" (platform key); OpenRouter itself would fail. */
  const fetchSpy = vi.fn(async (url: string | URL | Request) =>
    String(url).endsWith('/v1/internal/workspace/ai-key/resolve')
      ? Response.json({ source: 'platform' })
      : new Response('{}', { status: 500 })
  );
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'k';
    process.env.PAPER_API_BASE = 'http://worker.test';
    process.env.PAPER_INTERNAL_SECRET = 's';
    // Unreachable on purpose: any Postgres access would reject the promise.
    process.env.DATABASE_URL = 'postgresql://x:y@127.0.0.1:1/none';
    vi.stubGlobal('fetch', fetchSpy);
    fetchSpy.mockClear();
    invalidateOpenRouterCredential();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...env };
  });

  it('drops an event from an older merge generation without touching Postgres or OpenRouter', async () => {
    const redis = { get: vi.fn(async () => '5') } as unknown as Redis;
    await expect(processEmbedMessage(ev(4), { redis })).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('processes an event of the current generation', async () => {
    const redis = { get: vi.fn(async () => '5') } as unknown as Redis;
    // Resolves the workspace key, then reaches Postgres (unreachable) → rejects, i.e. it was not dropped.
    await expect(processEmbedMessage(ev(5), { redis })).rejects.toBeDefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
