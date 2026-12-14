import { NextResponse } from 'next/server';

/** Default timeout for short internal Worker calls (lookup, list, update). */
export const WORKER_FETCH_TIMEOUT_MS = 15_000;
/** Longer timeout for Worker calls that do heavier work (translate, reprocess enqueue). */
export const WORKER_SLOW_FETCH_TIMEOUT_MS = 60_000;

/** True when `fetch` was aborted by `AbortSignal.timeout` (or another abort). */
export function isWorkerTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

/** Status embedded by `postInternal` errors: `Worker request failed (403): …`. */
export function workerStatusFromError(error: unknown): number | null {
  const msg = error instanceof Error ? error.message : '';
  const m = /Worker request failed \((\d+)\)/.exec(msg);
  return m ? Number(m[1]) : null;
}

/**
 * Map an error from an internal Worker call to a JSON response:
 * timeout → 504, Worker 403/404 → passed through, anything else → 502.
 */
export function workerErrorResponse(
  error: unknown,
  fallbackMessage: string,
  extra: Record<string, unknown> = {}
): NextResponse {
  if (isWorkerTimeoutError(error)) {
    return NextResponse.json({ ...extra, error: 'Upstream request timed out' }, { status: 504 });
  }
  const code = workerStatusFromError(error);
  if (code === 403) {
    return NextResponse.json({ ...extra, error: 'Forbidden' }, { status: 403 });
  }
  if (code === 404) {
    return NextResponse.json({ ...extra, error: 'Not found' }, { status: 404 });
  }
  // Don't echo upstream error text (it can contain internal URLs and Worker details); log it.
  console.error('[worker]', fallbackMessage, error instanceof Error ? error.message : error);
  return NextResponse.json({ ...extra, error: fallbackMessage }, { status: 502 });
}
