import type { DomainEvent } from '@paper/shared';
import type { PaperBindings } from '../types';

/**
 * Enqueue domain events to Redis by POSTing to the **jobs** process HTTP sidecar
 * (`apps/jobs` `PAPER_ENQUEUE_HTTP_PORT` → `POST /enqueue`), which `LPUSH`es using
 * `REDIS_URL` and `ioredis`.
 *
 * Cloudflare Workers cannot open raw Redis TCP, so the Worker must not use
 * `REDIS_URL` directly. One Redis (`REDIS_URL` in root `.env`) for jobs; one URL
 * (`PAPER_ENQUEUE_BASE_URL`) for the Worker to reach the same queues through HTTP.
 */
export async function lpushDomainEvent(
  env: PaperBindings,
  ev: DomainEvent
): Promise<{ ok: boolean; configured: boolean; error?: string }> {
  const base = (env.PAPER_ENQUEUE_BASE_URL ?? '').replace(/\/$/, '');
  if (!base) {
    return { ok: false, configured: false, error: 'PAPER_ENQUEUE_BASE_URL is not set' };
  }
  try {
    const r = await fetch(`${base}/enqueue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ev),
    });
    if (r.status === 202 || r.status === 200) {
      return { ok: true, configured: true };
    }
    const t = await r.text();
    return { ok: false, configured: true, error: `enqueue HTTP ${r.status}: ${t}` };
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    const connFail =
      /fetch failed|ECONNREFUSED|ECONNRESET|connection refused|NetworkError|network.*fail|Network connection lost/i.test(
        raw
      );
    if (connFail) {
      return {
        ok: false,
        configured: true,
        error: `Enqueue unreachable (${raw}). Is apps/jobs running with PAPER_ENQUEUE_HTTP_PORT set (same port as Worker PAPER_ENQUEUE_BASE_URL)?`,
      };
    }
    return { ok: false, configured: true, error: raw };
  }
}
