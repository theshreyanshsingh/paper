/**
 * `fetch` with a response-headers timeout, caller abort propagation, and bounded retries on
 * transient upstream statuses (429/502/503/504), honoring `Retry-After`.
 */

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const MAX_RETRY_DELAY_MS = 10_000;

export type FetchRetryOpts = {
  /** Caller cancellation (e.g. `ctx.signal`). Stays linked to the response body after headers. */
  signal?: AbortSignal;
  /** Abort if response headers have not arrived within this many ms. */
  headersTimeoutMs: number;
  /**
   * When true, the timeout also covers reading the body (use for small JSON responses).
   * When false (default), the timer is cleared once headers arrive (use for streams).
   */
  timeoutCoversBody?: boolean;
  /** Retries after the first attempt (default 2). */
  maxRetries?: number;
};

function parseRetryAfterMs(h: string | null): number | undefined {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(h);
  if (Number.isFinite(at)) return Math.max(0, at - Date.now());
  return undefined;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
      return;
    }
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('aborted'));
    };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchWithRetry(url: string, init: RequestInit, opts: FetchRetryOpts): Promise<Response> {
  const maxRetries = opts.maxRetries ?? 2;
  for (let attempt = 0; ; attempt++) {
    if (opts.signal?.aborted) {
      throw opts.signal.reason instanceof Error ? opts.signal.reason : new Error('aborted');
    }
    const ac = new AbortController();
    const onParentAbort = () => ac.abort(opts.signal?.reason);
    opts.signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(
      () => ac.abort(new Error(`upstream timeout after ${opts.headersTimeoutMs}ms`)),
      opts.headersTimeoutMs
    );
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: ac.signal });
    } catch (e) {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onParentAbort);
      if (ac.signal.aborted && !opts.signal?.aborted && ac.signal.reason instanceof Error) {
        throw ac.signal.reason;
      }
      throw e;
    }
    if (!opts.timeoutCoversBody) clearTimeout(timer);

    if (RETRYABLE_STATUSES.has(res.status) && attempt < maxRetries) {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onParentAbort);
      try {
        await res.body?.cancel();
      } catch {
        /* noop */
      }
      const fromHeader = parseRetryAfterMs(res.headers.get('Retry-After'));
      const backoff = 500 * 2 ** attempt + Math.floor(Math.random() * 250);
      await sleep(Math.min(fromHeader ?? backoff, MAX_RETRY_DELAY_MS), opts.signal);
      continue;
    }
    return res;
  }
}
