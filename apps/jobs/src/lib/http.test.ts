import { afterEach, describe, expect, it, vi } from 'vitest';
import { backoffMs, errorForResponse, fetchRetry, isPermanentError } from './http';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchRetry', () => {
  it('retries 503 then succeeds', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', f);
    const res = await fetchRetry('https://x.test/a', { method: 'GET' }, { attempts: 3, baseDelayMs: 1 });
    expect(res.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 400', async () => {
    const f = vi.fn().mockResolvedValue(new Response('bad', { status: 400 }));
    vi.stubGlobal('fetch', f);
    const res = await fetchRetry('https://x.test/a', {}, { attempts: 3, baseDelayMs: 1 });
    expect(res.status).toBe(400);
    expect(f).toHaveBeenCalledTimes(1);
    expect(isPermanentError(await errorForResponse('x', res))).toBe(true);
  });

  it('throws a retryable error after repeated network failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(fetchRetry('https://x.test/a', {}, { attempts: 2, baseDelayMs: 1 })).rejects.toMatchObject({
      name: 'RetryableError',
    });
  });
});

describe('backoffMs', () => {
  it('grows and is capped', () => {
    for (let a = 1; a < 20; a++) {
      expect(backoffMs(a, 1_000, 60_000)).toBeLessThanOrEqual(60_000);
    }
    expect(backoffMs(1, 1_000)).toBeGreaterThanOrEqual(500);
  });
});
