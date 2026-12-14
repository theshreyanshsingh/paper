import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Redis from 'ioredis';
import { processRecordingTranscription } from './recording-stt';

function fakeRedis(lastStart: number | null) {
  const store = new Map<string, string>();
  if (lastStart != null) store.set('paper:merge:last-start:rec-1', String(lastStart));
  return {
    store,
    set: vi.fn(async (k: string, v: string) => {
      if (k.startsWith('paper:lock:') && store.has(k)) return null;
      store.set(k, v);
      return 'OK';
    }),
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    eval: vi.fn(async () => 1),
  };
}

const ev = (occurredAt: string) => ({
  type: 'recording.transcription.requested' as const,
  workspaceId: 'ws-1',
  recordingId: 'rec-1',
  r2Prefix: 'recordings/ws-1/rec-1',
  idempotencyKey: 'k',
  occurredAt,
  expectedParts: 1,
});

describe('merge coalescing', () => {
  const fetchSpy = vi.fn(async () => new Response('{}', { status: 403 }));
  beforeEach(() => {
    process.env.PAPER_API_BASE = 'https://api.test';
    process.env.PAPER_INTERNAL_SECRET = 's';
    vi.stubGlobal('fetch', fetchSpy);
    fetchSpy.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('skips a request queued before the last successful merge started', async () => {
    const r = fakeRedis(Date.now());
    await processRecordingTranscription(ev(new Date(Date.now() - 60_000).toISOString()), {
      redis: r as unknown as Redis,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.eval).toHaveBeenCalled(); // lock released
  });

  it('runs a request newer than the last merge', { timeout: 20_000 }, async () => {
    const r = fakeRedis(Date.now() - 60 * 60_000);
    await expect(
      processRecordingTranscription(ev(new Date().toISOString()), { redis: r as unknown as Redis })
    ).rejects.toBeDefined(); // reaches the (failing) internal API, i.e. the merge actually ran
    expect(fetchSpy).toHaveBeenCalled();
  });
});
