import {
  calendarAttendeeSchema,
  GOOGLE_CALENDAR_EVENTS_SCOPE,
  type GoogleCalendarStatus,
  type RecordingCalendarEvent,
} from '@paper/shared';
import type { PaperBindings } from '../types';
import { decryptSecret, encryptSecret, importByokEncryptionKey } from './byok-crypto';
import { calendarAttendees, calendarEventTitle, pickCalendarEvent } from './google-calendar-match';

/**
 * Per-user Google Calendar connection: the refresh token is kept encrypted in D1
 * (`google_calendar_connections`, AES-GCM with `PAPER_BYOK_ENCRYPTION_KEY`, bound to the user id),
 * and the OAuth client secret never leaves the Worker. Access tokens are minted per use and dropped.
 *
 * When a user starts a recording, {@link matchRecordingToCalendarEvent} runs in the background
 * (`waitUntil`): it lists their primary-calendar events around now, picks the event the recording
 * belongs to (rules in `google-calendar-match.ts`), names the recording after it unless it already
 * has a title, and stores the event's attendees for display. Attendees are never invited or emailed.
 */

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_CALENDAR_EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

const GOOGLE_TIMEOUT_MS = 8_000;
/** Events are listed from this long before now to this long after. */
const LOOKUP_WINDOW_SEC = 60 * 60;
const MAX_EVENTS = 100;

/** Scopes that let Paper read event details; the token must carry one of them. */
const EVENT_READ_SCOPES = new Set([
  GOOGLE_CALENDAR_EVENTS_SCOPE,
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar',
]);

export type GoogleOAuthClient = { clientId: string; clientSecret: string };

export function googleCalendarClient(env: PaperBindings): GoogleOAuthClient | null {
  const clientId = env.GOOGLE_CALENDAR_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** The Google client and the encryption key, or `null` when this server is not set up for it. */
export async function googleCalendarSetup(
  env: PaperBindings
): Promise<{ client: GoogleOAuthClient; key: CryptoKey } | null> {
  const client = googleCalendarClient(env);
  if (!client) return null;
  const key = await importByokEncryptionKey(env.PAPER_BYOK_ENCRYPTION_KEY);
  return key ? { client, key } : null;
}

/** Binds a stored refresh token to its user (AES-GCM additional data). */
function tokenAad(userId: string): string {
  return `paper:google-calendar:refresh-token:${userId}`;
}

export type GoogleCalendarConnectionRow = {
  user_id: string;
  google_sub: string | null;
  google_email: string | null;
  refresh_token_ciphertext: string;
  scope: string;
  status: 'active' | 'reconnect';
  created_at: number;
  updated_at: number;
};

function isMissingTable(e: unknown): boolean {
  return /no such table/i.test(e instanceof Error ? e.message : String(e));
}

export async function readGoogleCalendarConnection(
  db: D1Database,
  userId: string
): Promise<GoogleCalendarConnectionRow | null> {
  try {
    return await db
      .prepare(
        `SELECT user_id, google_sub, google_email, refresh_token_ciphertext, scope, status, created_at, updated_at
         FROM google_calendar_connections WHERE user_id = ?1`
      )
      .bind(userId)
      .first<GoogleCalendarConnectionRow>();
  } catch (e) {
    // Migration 0034 not applied yet: nobody can be connected.
    if (isMissingTable(e)) {
      console.warn('[google-calendar] google_calendar_connections table missing; apply D1 migration 0034');
      return null;
    }
    throw e;
  }
}

export async function googleCalendarStatus(env: PaperBindings, userId: string): Promise<GoogleCalendarStatus> {
  const [row, setup] = await Promise.all([readGoogleCalendarConnection(env.DB, userId), googleCalendarSetup(env)]);
  return {
    available: setup != null,
    connected: row != null,
    email: row?.google_email ?? null,
    needsReconnect: row?.status === 'reconnect',
    connectedAt: row?.created_at ?? null,
  };
}

export async function storeGoogleCalendarConnection(
  db: D1Database,
  key: CryptoKey,
  input: { userId: string; googleSub: string | null; googleEmail: string | null; refreshToken: string; scope: string }
): Promise<void> {
  const ciphertext = await encryptSecret(key, input.refreshToken, tokenAad(input.userId));
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO google_calendar_connections
         (user_id, google_sub, google_email, refresh_token_ciphertext, scope, status, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?6)
       ON CONFLICT(user_id) DO UPDATE SET
         google_sub = excluded.google_sub,
         google_email = excluded.google_email,
         refresh_token_ciphertext = excluded.refresh_token_ciphertext,
         scope = excluded.scope,
         status = 'active',
         created_at = excluded.created_at,
         updated_at = excluded.updated_at`
    )
    .bind(input.userId, input.googleSub, input.googleEmail, ciphertext, input.scope, now)
    .run();
}

/** The stored refresh token, or `null` when it cannot be decrypted (key missing or changed). */
export async function decryptRefreshToken(
  key: CryptoKey | null,
  row: Pick<GoogleCalendarConnectionRow, 'user_id' | 'refresh_token_ciphertext'>
): Promise<string | null> {
  if (!key) return null;
  try {
    return await decryptSecret(key, row.refresh_token_ciphertext, tokenAad(row.user_id));
  } catch (e) {
    console.error('[google-calendar] could not decrypt a stored token', e instanceof Error ? e.message : e);
    return null;
  }
}

export async function deleteGoogleCalendarConnection(db: D1Database, userId: string): Promise<void> {
  await db.prepare('DELETE FROM google_calendar_connections WHERE user_id = ?1').bind(userId).run();
}

/**
 * Google refused the stored token: the card shows "Reconnect". Only touches the row holding that
 * token, so a reconnect that landed in the meantime is not undone.
 */
export async function markGoogleCalendarNeedsReconnect(db: D1Database, userId: string, ciphertext: string): Promise<void> {
  await db
    .prepare(
      `UPDATE google_calendar_connections SET status = 'reconnect', updated_at = ?1
       WHERE user_id = ?2 AND refresh_token_ciphertext = ?3`
    )
    .bind(Math.floor(Date.now() / 1000), userId, ciphertext)
    .run();
}

// ---------------------------------------------------------------------------------------------------
// Google OAuth and Calendar API calls
// ---------------------------------------------------------------------------------------------------

type GoogleJson = Record<string, unknown>;

async function googleFetch(url: string, init: RequestInit): Promise<{ status: number; body: GoogleJson | null } | null> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS) });
  } catch (e) {
    console.warn('[google-calendar] could not reach Google', new URL(url).pathname, e instanceof Error ? e.message : e);
    return null;
  }
  const body = (await res.json().catch(() => null)) as unknown;
  return { status: res.status, body: body && typeof body === 'object' ? (body as GoogleJson) : null };
}

function postForm(url: string, form: Record<string, string>) {
  return googleFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * `sub` and `email` from the ID token in a token response. It comes straight from Google's token
 * endpoint over TLS, so the signature check can be skipped (OpenID Connect Core 3.1.3.7); the
 * audience must still be this client.
 */
export function idTokenIdentity(idToken: string | null, clientId: string): { sub: string | null; email: string | null } {
  const none = { sub: null, email: null };
  const part = idToken?.split('.')[1];
  if (!part) return none;
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (ch) => ch.charCodeAt(0)))) as GoogleJson;
    const aud = claims.aud;
    if (!(aud === clientId || (Array.isArray(aud) && aud.includes(clientId)))) return none;
    const email = str(claims.email);
    return { sub: str(claims.sub), email: email ? email.toLowerCase() : null };
  } catch {
    return none;
  }
}

export function grantsEventAccess(scope: string): boolean {
  return scope.split(/\s+/).some((s) => EVENT_READ_SCOPES.has(s));
}

export type CodeExchangeResult =
  | {
      ok: true;
      refreshToken: string | null;
      accessToken: string | null;
      scope: string;
      googleSub: string | null;
      googleEmail: string | null;
    }
  | { ok: false; code: 'invalid_grant' | 'google_error' };

/** Authorization code → tokens (`authorization_code` grant, with the PKCE verifier when given). */
export async function exchangeGoogleAuthorizationCode(
  client: GoogleOAuthClient,
  input: { code: string; redirectUri: string; codeVerifier?: string }
): Promise<CodeExchangeResult> {
  const r = await postForm(GOOGLE_TOKEN_URL, {
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    ...(input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
  });
  if (!r) return { ok: false, code: 'google_error' };
  if (r.status !== 200) {
    const error = str(r.body?.error);
    // Google's own error code is safe to log; never the body (it can echo the request).
    console.warn('[google-calendar] code exchange refused', r.status, error);
    return { ok: false, code: error === 'invalid_grant' ? 'invalid_grant' : 'google_error' };
  }
  const identity = idTokenIdentity(str(r.body?.id_token), client.clientId);
  return {
    ok: true,
    refreshToken: str(r.body?.refresh_token),
    accessToken: str(r.body?.access_token),
    scope: str(r.body?.scope) ?? '',
    googleSub: identity.sub,
    googleEmail: identity.email,
  };
}

export type RefreshResult = { ok: true; accessToken: string } | { ok: false; reason: 'invalid_grant' | 'error' };

export async function refreshGoogleAccessToken(client: GoogleOAuthClient, refreshToken: string): Promise<RefreshResult> {
  const r = await postForm(GOOGLE_TOKEN_URL, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: client.clientId,
    client_secret: client.clientSecret,
  });
  if (!r) return { ok: false, reason: 'error' };
  const accessToken = str(r.body?.access_token);
  if (r.status === 200 && accessToken) return { ok: true, accessToken };
  const error = str(r.body?.error);
  if (error === 'invalid_grant') return { ok: false, reason: 'invalid_grant' };
  // `invalid_client` / `unauthorized_client`: the server's Google settings are wrong, not the user's.
  console.warn('[google-calendar] token refresh failed', r.status, error);
  return { ok: false, reason: 'error' };
}

/** Revokes the grant at Google. True when Google confirms, or says the token is already invalid. */
export async function revokeGoogleToken(token: string): Promise<boolean> {
  const r = await postForm(GOOGLE_REVOKE_URL, { token });
  if (!r) return false;
  if (r.status === 200) return true;
  if (r.status === 400 && str(r.body?.error) === 'invalid_token') return true;
  console.warn('[google-calendar] revoke failed', r.status, str(r.body?.error));
  return false;
}

/** The user's primary-calendar events overlapping now ± 1 hour, recurring events expanded. */
export async function listGoogleCalendarEventsAround(
  accessToken: string,
  nowSec: number
): Promise<{ ok: true; items: unknown[] } | { ok: false; status: number }> {
  const url = new URL(GOOGLE_CALENDAR_EVENTS_URL);
  url.searchParams.set('timeMin', new Date((nowSec - LOOKUP_WINDOW_SEC) * 1000).toISOString());
  url.searchParams.set('timeMax', new Date((nowSec + LOOKUP_WINDOW_SEC) * 1000).toISOString());
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('orderBy', 'startTime');
  url.searchParams.set('maxResults', String(MAX_EVENTS));
  const r = await googleFetch(url.toString(), { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r) return { ok: false, status: 0 };
  if (r.status !== 200) {
    // 403 usually means the Google Calendar API is not enabled for the OAuth client's project.
    console.warn('[google-calendar] events list failed', r.status, r.status === 403 ? '(is the Google Calendar API enabled?)' : '');
    return { ok: false, status: r.status };
  }
  const items = r.body?.items;
  return { ok: true, items: Array.isArray(items) ? items : [] };
}

// ---------------------------------------------------------------------------------------------------
// Matching at recording start
// ---------------------------------------------------------------------------------------------------

export type CalendarMatchOutcome =
  | 'unavailable'
  | 'not_connected'
  | 'needs_reconnect'
  | 'token_rejected'
  | 'google_error'
  | 'no_match'
  | 'matched'
  | 'recording_gone';

/**
 * Background step of `POST /workspaces/:ws/recordings/start` (never awaited by the request).
 * On a match, stores the event and its attendees and, only when the recording has no title yet,
 * names it after the event: a title the user typed (at start or since) always wins, and the jobs'
 * AI title later only fills a title that is still empty (`/recording/complete-stt`), so it never
 * replaces the calendar's.
 */
export async function matchRecordingToCalendarEvent(
  env: PaperBindings,
  input: { recordingId: string; userId: string; sourceUrl: string | null; nowSec: number }
): Promise<CalendarMatchOutcome> {
  // Cheap checks first: nothing to do for most users and on servers without the integration.
  if (!googleCalendarClient(env) || !env.PAPER_BYOK_ENCRYPTION_KEY?.trim()) return 'unavailable';
  const row = await readGoogleCalendarConnection(env.DB, input.userId);
  if (!row) return 'not_connected';
  if (row.status === 'reconnect') return 'needs_reconnect';
  const setup = await googleCalendarSetup(env);
  if (!setup) return 'unavailable';

  const refreshToken = await decryptRefreshToken(setup.key, row);
  if (!refreshToken) {
    // Encryption key changed since it was stored: only a new connection can fix that.
    await markGoogleCalendarNeedsReconnect(env.DB, input.userId, row.refresh_token_ciphertext);
    return 'token_rejected';
  }
  const token = await refreshGoogleAccessToken(setup.client, refreshToken);
  if (!token.ok) {
    if (token.reason === 'invalid_grant') {
      await markGoogleCalendarNeedsReconnect(env.DB, input.userId, row.refresh_token_ciphertext);
      return 'token_rejected';
    }
    return 'google_error';
  }
  const listed = await listGoogleCalendarEventsAround(token.accessToken, input.nowSec);
  if (!listed.ok) return 'google_error';

  const match = pickCalendarEvent(listed.items, input.sourceUrl, input.nowSec);
  if (!match) return 'no_match';

  const title = calendarEventTitle(match.event);
  const attendees = calendarAttendees(match.event);
  const now = Math.floor(Date.now() / 1000);
  const statements = [
    env.DB.prepare(
      `INSERT OR REPLACE INTO recording_calendar_events
         (recording_id, provider, event_id, summary, attendees_json, matched_by, event_start, event_end, created_at)
       SELECT ?1, 'google', ?2, ?3, ?4, ?5, ?6, ?7, ?8
       WHERE EXISTS (SELECT 1 FROM recordings WHERE id = ?1 AND user_id = ?9)`
    ).bind(
      input.recordingId,
      match.event.id.slice(0, 1024),
      title,
      JSON.stringify(attendees),
      match.matchedBy,
      match.startSec,
      match.endSec,
      now,
      input.userId
    ),
  ];
  if (title) {
    statements.push(
      env.DB.prepare(
        `UPDATE recordings SET title = ?1, updated_at = ?2
         WHERE id = ?3 AND user_id = ?4 AND (title IS NULL OR TRIM(title) = '')`
      ).bind(title, now, input.recordingId, input.userId)
    );
  }
  const [inserted] = await env.DB.batch(statements);
  return (inserted?.meta?.changes ?? 0) > 0 ? 'matched' : 'recording_gone';
}

/** The event a recording was matched to, for its page; `null` when it has none. */
export async function readRecordingCalendarEvent(db: D1Database, recordingId: string): Promise<RecordingCalendarEvent | null> {
  let row: { summary: string | null; attendees_json: string } | null;
  try {
    row = await db
      .prepare('SELECT summary, attendees_json FROM recording_calendar_events WHERE recording_id = ?1')
      .bind(recordingId)
      .first<{ summary: string | null; attendees_json: string }>();
  } catch (e) {
    if (isMissingTable(e)) return null;
    throw e;
  }
  if (!row) return null;
  let attendees: RecordingCalendarEvent['attendees'] = [];
  try {
    const parsed = calendarAttendeeSchema.array().safeParse(JSON.parse(row.attendees_json));
    if (parsed.success) attendees = parsed.data;
  } catch {
    /* keep the title even if the stored list is unreadable */
  }
  return { title: row.summary, attendees };
}
