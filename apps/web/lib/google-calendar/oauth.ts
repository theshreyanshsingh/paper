import { base64url, errors, jwtVerify, SignJWT } from 'jose';
import { GOOGLE_CALENDAR_OAUTH_SCOPES } from '@paper/shared';

/**
 * Google Calendar connect flow (web side). The browser goes to Google with a signed, expiring `state`
 * bound to the signed-in user, plus a PKCE challenge. The matching nonce and PKCE verifier sit in an
 * httpOnly cookie scoped to these routes, so a callback only completes in the browser that started
 * it, for the user who started it (CSRF). The code itself is exchanged by the Worker, which holds the
 * client secret.
 */

export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_CALENDAR_ROUTES_PATH = '/api/integrations/google-calendar';
export const GOOGLE_CALENDAR_CALLBACK_PATH = `${GOOGLE_CALENDAR_ROUTES_PATH}/callback`;
export const GOOGLE_CALENDAR_OAUTH_COOKIE = 'paper_gcal_oauth';
/** How long the user has on Google's consent screen. */
export const GOOGLE_CALENDAR_STATE_TTL_SEC = 10 * 60;

const STATE_AUDIENCE = 'paper:google-calendar-connect';
const WORKSPACE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** Workspace whose Settings page the user returns to (only ids that are safe in a path). */
export function safeWorkspaceId(raw: unknown): string | null {
  return typeof raw === 'string' && WORKSPACE_ID_RE.test(raw) ? raw : null;
}

/** The web app's Google client id; `null` when the integration is not configured here. */
export function googleCalendarWebClientId(): string | null {
  return process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim() || null;
}

/** The web app's public origin: `AUTH_URL`, else `NEXT_PUBLIC_APP_URL`, else the request's origin. */
export function appOrigin(requestUrl: string): string {
  const configured = process.env.AUTH_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  try {
    return new URL(configured || requestUrl).origin;
  } catch {
    return new URL(requestUrl).origin;
  }
}

/**
 * `{AUTH_URL}/api/integrations/google-calendar/callback`. Sent to Google and, unchanged, to the
 * Worker for the code exchange; it must be listed under the OAuth client's authorized redirect URIs.
 */
export function googleCalendarRedirectUri(requestUrl: string): string {
  return `${appOrigin(requestUrl)}${GOOGLE_CALENDAR_CALLBACK_PATH}`;
}

/** Cookie holding the nonce and PKCE verifier between the connect and callback routes. */
export function googleCalendarCookieOptions(requestUrl: string, maxAge = GOOGLE_CALENDAR_STATE_TTL_SEC) {
  return {
    httpOnly: true,
    // Lax: the cookie must come along on the top-level redirect back from Google.
    sameSite: 'lax' as const,
    secure: appOrigin(requestUrl).startsWith('https:'),
    path: GOOGLE_CALENDAR_ROUTES_PATH,
    maxAge,
  };
}

/** Keeps the state key apart from every other use of `AUTH_SECRET`. */
async function stateKey(secret: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`paper:google-calendar-state:v1:${secret}`));
  return new Uint8Array(digest);
}

function randomToken(bytes = 32): string {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url.encode(new Uint8Array(digest));
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type GoogleCalendarOAuthStart = {
  /** `state` for Google's authorization URL. */
  state: string;
  /** Value for the httpOnly cookie: `<nonce>.<pkce verifier>`. */
  cookieValue: string;
  codeChallenge: string;
};

export async function createGoogleCalendarOAuthState(input: {
  webUserId: string;
  workspaceId: string | null;
  secret: string;
  nowSec?: number;
}): Promise<GoogleCalendarOAuthStart> {
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const nonce = randomToken();
  const verifier = randomToken(48);
  const state = await new SignJWT({ n: nonce, ...(input.workspaceId ? { ws: input.workspaceId } : {}) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(input.webUserId)
    .setAudience(STATE_AUDIENCE)
    .setIssuedAt(nowSec)
    .setExpirationTime(nowSec + GOOGLE_CALENDAR_STATE_TTL_SEC)
    .sign(await stateKey(input.secret));
  return { state, cookieValue: `${nonce}.${verifier}`, codeChallenge: await pkceChallenge(verifier) };
}

export type GoogleCalendarStateCheck =
  | { ok: true; workspaceId: string | null; codeVerifier: string }
  | {
      ok: false;
      reason: 'invalid' | 'expired' | 'wrong_user' | 'cookie_mismatch';
      /** Where to send the user back, when the state is genuine and theirs (e.g. it only expired). */
      workspaceId: string | null;
    };

/**
 * Checks the `state` Google sent back: our signature, not expired, issued to this user, and matching
 * the nonce in this browser's cookie.
 */
export async function verifyGoogleCalendarOAuthState(input: {
  state: string | null;
  cookieValue: string | null | undefined;
  webUserId: string;
  secret: string;
  nowSec?: number;
}): Promise<GoogleCalendarStateCheck> {
  if (!input.state) return { ok: false, reason: 'invalid', workspaceId: null };
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(input.state, await stateKey(input.secret), {
      algorithms: ['HS256'],
      audience: STATE_AUDIENCE,
      ...(input.nowSec != null ? { currentDate: new Date(input.nowSec * 1000) } : {}),
    }));
  } catch (e) {
    // The signature is checked before expiry, so an expired state's payload is still ours.
    if (e instanceof errors.JWTExpired && e.payload.sub === input.webUserId) {
      return { ok: false, reason: 'expired', workspaceId: safeWorkspaceId(e.payload.ws) };
    }
    return { ok: false, reason: 'invalid', workspaceId: null };
  }
  if (payload.sub !== input.webUserId) return { ok: false, reason: 'wrong_user', workspaceId: null };
  const workspaceId = safeWorkspaceId(payload.ws);
  const [nonce, verifier, ...rest] = (input.cookieValue ?? '').split('.');
  if (!nonce || !verifier || rest.length > 0 || typeof payload.n !== 'string' || !sameString(nonce, payload.n)) {
    return { ok: false, reason: 'cookie_mismatch', workspaceId };
  }
  return { ok: true, workspaceId, codeVerifier: verifier };
}

export function googleCalendarAuthorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_CALENDAR_OAUTH_SCOPES.join(' '));
  // A refresh token, so Paper can read the calendar when a recording starts later.
  url.searchParams.set('access_type', 'offline');
  // Google only issues a new refresh token on the consent screen.
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

/** Outcome shown on the Settings card after the callback (`?calendar=<notice>`). */
export type GoogleCalendarNotice = 'connected' | 'denied' | 'expired' | 'scope' | 'unavailable' | 'failed';

export function settingsPathWithNotice(workspaceId: string | null, notice: GoogleCalendarNotice): string {
  if (!workspaceId) return '/dashboard';
  return `/w/${encodeURIComponent(workspaceId)}/settings?section=integrations&calendar=${notice}`;
}
