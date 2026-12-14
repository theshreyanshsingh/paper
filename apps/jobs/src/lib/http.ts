/**
 * HTTP helpers for jobs: timeouts, bounded retries with backoff, and error classes the queue
 * registry understands (`RetryableError` → re-enqueue with backoff, `PermanentError` → dead-letter).
 */

export type JobError = Error & { retryable: boolean; retryAfterMs?: number; defer?: boolean };

/** Not a failure (e.g. another worker holds the merge lock): run again later without using up an attempt. */
export function deferError(message: string, retryAfterMs: number): JobError {
  const e = retryableError(message, retryAfterMs);
  e.name = 'DeferError';
  e.defer = true;
  return e;
}

export function isDeferError(e: unknown): boolean {
  return e instanceof Error && (e as Partial<JobError>).defer === true;
}

/** Transient failure: the queue registry re-enqueues the event with exponential backoff. */
export function retryableError(message: string, retryAfterMs?: number): JobError {
  const e = new Error(message) as JobError;
  e.name = 'RetryableError';
  e.retryable = true;
  if (retryAfterMs != null) e.retryAfterMs = retryAfterMs;
  return e;
}

/** Failure that will not succeed on retry (bad config, missing object, 4xx): goes to dead-letter. */
export function permanentError(message: string): JobError {
  const e = new Error(message) as JobError;
  e.name = 'PermanentError';
  e.retryable = false;
  return e;
}

export function isPermanentError(e: unknown): boolean {
  return e instanceof Error && (e as Partial<JobError>).retryable === false;
}

export function retryAfterOf(e: unknown): number | undefined {
  return e instanceof Error ? (e as Partial<JobError>).retryAfterMs : undefined;
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Exponential backoff with full jitter, capped. */
export function backoffMs(attempt: number, baseMs = 1_000, capMs = 60_000): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp / 2 + Math.random() * (exp / 2));
}

function parseRetryAfterMs(h: string | null): number | undefined {
  if (!h) return undefined;
  const sec = Number(h);
  if (Number.isFinite(sec) && sec >= 0) return Math.min(sec * 1000, 120_000);
  const at = Date.parse(h);
  if (Number.isFinite(at)) return Math.max(0, Math.min(at - Date.now(), 120_000));
  return undefined;
}

export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  return fetch(url, { ...init, signal });
}

export type FetchRetryOptions = {
  /** Per-attempt timeout. */
  timeoutMs?: number;
  /** Total attempts including the first. */
  attempts?: number;
  baseDelayMs?: number;
  label?: string;
};

/**
 * Fetch with per-attempt timeout; retries network errors, timeouts and retryable HTTP statuses.
 * Returns the last `Response` (possibly non-OK, e.g. a 4xx that is not worth retrying).
 * Throws `RetryableError` if every attempt failed with a network error / timeout.
 * The request body must be re-sendable (string / Buffer / ArrayBuffer), not a stream.
 */
export async function fetchRetry(url: string, init: RequestInit, opts: FetchRetryOptions = {}): Promise<Response> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const label = opts.label ?? url.replace(/\?.*$/, '');
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetchWithTimeout(url, init, timeoutMs);
      if (res.ok || !isRetryableStatus(res.status) || attempt === attempts) {
        return res;
      }
      const wait = parseRetryAfterMs(res.headers.get('retry-after')) ?? backoffMs(attempt, opts.baseDelayMs ?? 1_000, 30_000);
      // Drain body so the connection can be reused.
      await res.text().catch(() => '');
      console.warn(`[http] ${label} → ${res.status}; retry ${attempt}/${attempts - 1} in ${wait}ms`);
      await sleep(wait);
    } catch (e) {
      lastErr = e;
      if (attempt === attempts) break;
      const wait = backoffMs(attempt, opts.baseDelayMs ?? 1_000, 30_000);
      console.warn(`[http] ${label} network error (${errMessage(e)}); retry ${attempt}/${attempts - 1} in ${wait}ms`);
      await sleep(wait);
    }
  }
  throw retryableError(`${label} failed after ${attempts} attempts: ${errMessage(lastErr)}`);
}

export function errMessage(e: unknown): string {
  if (e instanceof Error) {
    return e.name === 'TimeoutError' ? `timeout (${e.message})` : e.message;
  }
  return String(e);
}

/** Convert a non-OK response into the right error class (retryable vs permanent). */
export async function errorForResponse(label: string, res: Response): Promise<JobError> {
  const body = (await res.text().catch(() => '')).slice(0, 600);
  const msg = `${label} HTTP ${res.status}: ${body}`;
  return isRetryableStatus(res.status)
    ? retryableError(msg, parseRetryAfterMs(res.headers.get('retry-after')))
    : permanentError(msg);
}

/** Calls the Worker internal API (`PAPER_API_BASE` + `X-Paper-Internal`) with timeout + retries. */
export function internalApiConfig(): { base: string; secret: string } {
  const base = process.env.PAPER_API_BASE?.replace(/\/$/, '');
  const secret = process.env.PAPER_INTERNAL_SECRET;
  if (!base || !secret) {
    throw permanentError('PAPER_API_BASE and PAPER_INTERNAL_SECRET must be set for jobs');
  }
  return { base, secret };
}

export async function internalFetch(
  path: string,
  init: { method?: string; body?: unknown } = {},
  opts: FetchRetryOptions = {}
): Promise<Response> {
  const { base, secret } = internalApiConfig();
  const headers: Record<string, string> = { 'X-Paper-Internal': secret };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  return fetchRetry(
    `${base}${path}`,
    { method: init.method ?? (body ? 'POST' : 'GET'), headers, body },
    { timeoutMs: 30_000, attempts: 4, label: `internal ${path.replace(/\/[0-9a-f-]{20,}/gi, '/:id')}`, ...opts }
  );
}

/** `internalFetch` that throws (Retryable/Permanent) on non-OK. */
export async function internalFetchOk(
  path: string,
  init: { method?: string; body?: unknown } = {},
  opts: FetchRetryOptions = {}
): Promise<Response> {
  const res = await internalFetch(path, init, opts);
  if (!res.ok) {
    throw await errorForResponse(`internal ${path}`, res);
  }
  return res;
}
