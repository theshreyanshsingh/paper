import type { DomainEvent } from '@paper/shared';
import type { PaperBindings } from '../types';

const ENQUEUE_ATTEMPTS = 3;
const ENQUEUE_TIMEOUT_MS = 10_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Enqueue domain events to Redis by POSTing to the **jobs** process HTTP sidecar
 * (`apps/jobs` `PAPER_ENQUEUE_HTTP_PORT` → `POST /enqueue`), which `LPUSH`es using
 * `REDIS_URL` and `ioredis`.
 *
 * Cloudflare Workers cannot open raw Redis TCP, so the Worker must not use
 * `REDIS_URL` directly. One Redis (`REDIS_URL` in root `.env`) for jobs; one URL
 * (`PAPER_ENQUEUE_BASE_URL`) for the Worker to reach the same queues through HTTP.
 *
 * Sends `X-Paper-Internal` (jobs rejects unauthenticated enqueues) and retries transient failures
 * (network errors, timeouts, 5xx) with a short backoff.
 */
export async function lpushDomainEvent(
  env: PaperBindings,
  ev: DomainEvent
): Promise<{ ok: boolean; configured: boolean; error?: string }> {
  const base = (env.PAPER_ENQUEUE_BASE_URL ?? '').replace(/\/$/, '');
  if (!base) {
    return { ok: false, configured: false, error: 'PAPER_ENQUEUE_BASE_URL is not set' };
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (env.PAPER_INTERNAL_SECRET) {
    headers['X-Paper-Internal'] = env.PAPER_INTERNAL_SECRET;
  }
  const body = JSON.stringify(ev);
  let lastError = '';
  for (let attempt = 1; attempt <= ENQUEUE_ATTEMPTS; attempt++) {
    try {
      const r = await fetch(`${base}/enqueue`, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(ENQUEUE_TIMEOUT_MS),
      });
      if (r.status === 202 || r.status === 200) {
        return { ok: true, configured: true };
      }
      const t = await r.text().catch(() => '');
      lastError = `enqueue HTTP ${r.status}: ${t.slice(0, 300)}`;
      if (r.status < 500 && r.status !== 429) {
        break;
      }
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      lastError = /fetch failed|ECONNREFUSED|ECONNRESET|connection refused|NetworkError|network.*fail|Network connection lost|timed? ?out|abort/i.test(
        raw
      )
        ? `Enqueue unreachable (${raw}). Is apps/jobs running with PAPER_ENQUEUE_HTTP_PORT set (same port as Worker PAPER_ENQUEUE_BASE_URL)?`
        : raw;
    }
    if (attempt < ENQUEUE_ATTEMPTS) {
      await sleep(300 * attempt);
    }
  }
  return { ok: false, configured: true, error: lastError };
}
