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

/**
 * Map a non-OK Worker `Response` (from a raw `fetch`) to JSON. 4xx keeps its status and the
 * Worker's short user-facing `error` string (e.g. "Thread is already running"); 5xx and
 * non-JSON bodies go through `workerErrorResponse` (logged, generic message).
 */
export async function workerHttpErrorResponse(
  res: Response,
  fallbackMessage: string,
  extra: Record<string, unknown> = {}
): Promise<NextResponse> {
  const text = await res.text().catch(() => '');
  if (res.status >= 400 && res.status < 500) {
    let msg: string | null = null;
    let code: string | null = null;
    try {
      const j = JSON.parse(text) as { error?: unknown; code?: unknown } | null;
      if (j && typeof j.error === 'string' && j.error.length <= 300) msg = j.error;
      // Machine-readable reason (e.g. `openrouter_key_required`): lets clients tell apart errors
      // that share a status code.
      if (j && typeof j.code === 'string' && /^[a-z0-9_]{1,64}$/.test(j.code)) code = j.code;
    } catch {
      /* not JSON */
    }
    if (!msg) console.error('[worker]', fallbackMessage, res.status, text.slice(0, 2048));
    return NextResponse.json(
      { ...extra, error: msg ?? fallbackMessage, ...(code ? { code } : {}) },
      { status: res.status }
    );
  }
  return workerErrorResponse(
    new Error(`Worker request failed (${res.status}): ${text.slice(0, 2048)}`),
    fallbackMessage,
    extra
  );
}

/** `ensureWebWorkspace` failed: log the details, return a generic message. */
export function workspaceSetupErrorResponse(error: unknown): NextResponse {
  if (isWorkerTimeoutError(error)) {
    return NextResponse.json({ error: 'Workspace setup timed out' }, { status: 504 });
  }
  console.error('[workspace] setup failed', error instanceof Error ? error.message : error);
  return NextResponse.json({ error: 'Workspace setup failed' }, { status: 503 });
}
