import {
  googleCalendarConnectErrorCodeSchema,
  googleCalendarDisconnectResultSchema,
  googleCalendarStatusSchema,
  type GoogleCalendarConnectErrorCode,
  type GoogleCalendarDisconnectResult,
  type GoogleCalendarStatus,
} from '@paper/shared';
import { postInternalResult } from '@/lib/workspace-api';

/**
 * The signed-in user's Google Calendar connection, via the Worker's internal routes. Tokens never come
 * back: only the status (account email, whether Google wants a reconnect).
 */

export type WorkerResult<T> = { ok: true; data: T } | { ok: false; status: number; code: string | null };

/** The code exchange calls Google (up to 8 s on the Worker). */
const CONNECT_TIMEOUT_MS = 25_000;

async function call<T>(
  action: 'status' | 'connect' | 'disconnect',
  body: Record<string, unknown>,
  parse: (data: unknown) => T | null,
  timeoutMs?: number
): Promise<WorkerResult<T>> {
  const r = await postInternalResult<unknown>(`/v1/internal/google-calendar/${action}`, body, timeoutMs);
  if (!r.ok) {
    const code = (r.body as { code?: unknown } | null)?.code;
    return { ok: false, status: r.status, code: typeof code === 'string' ? code : null };
  }
  const data = parse(r.data);
  return data ? { ok: true, data } : { ok: false, status: 502, code: null };
}

const parseStatus = (d: unknown) => googleCalendarStatusSchema.safeParse(d).data ?? null;

export function fetchGoogleCalendarStatus(webUserId: string): Promise<WorkerResult<GoogleCalendarStatus>> {
  return call('status', { webUserId }, parseStatus);
}

export function connectGoogleCalendar(input: {
  webUserId: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<WorkerResult<GoogleCalendarStatus>> {
  return call('connect', input, parseStatus, CONNECT_TIMEOUT_MS);
}

export function disconnectGoogleCalendar(webUserId: string): Promise<WorkerResult<GoogleCalendarDisconnectResult>> {
  return call('disconnect', { webUserId }, (d) => googleCalendarDisconnectResultSchema.safeParse(d).data ?? null);
}

export function connectErrorCode(code: string | null): GoogleCalendarConnectErrorCode | null {
  return googleCalendarConnectErrorCodeSchema.safeParse(code).data ?? null;
}
