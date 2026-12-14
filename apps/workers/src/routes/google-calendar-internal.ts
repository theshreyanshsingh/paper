import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  GOOGLE_CALENDAR_UNAVAILABLE_CODE,
  type GoogleCalendarConnectErrorCode,
  type GoogleCalendarDisconnectResult,
} from '@paper/shared';
import { requireInternal } from '../middleware/internal-auth';
import {
  decryptRefreshToken,
  deleteGoogleCalendarConnection,
  exchangeGoogleAuthorizationCode,
  googleCalendarSetup,
  googleCalendarStatus,
  grantsEventAccess,
  readGoogleCalendarConnection,
  revokeGoogleToken,
  storeGoogleCalendarConnection,
} from '../lib/google-calendar';
import { importByokEncryptionKey } from '../lib/byok-crypto';
import type { PaperBindings } from '../types';

/**
 * `/v1/internal/google-calendar/*`: the signed-in user's own Google Calendar connection, for the web
 * Settings card and OAuth callback. Each route acts for `webUserId` only. Tokens never leave the
 * Worker: responses carry the connection status (account email, whether it needs reconnecting).
 */
const app = new Hono<{ Bindings: PaperBindings }>();

type Ctx = Context<{ Bindings: PaperBindings }>;

function runInBackground(c: Ctx, p: Promise<unknown>): void {
  let ec: { waitUntil?: (p: Promise<unknown>) => void } | undefined;
  try {
    ec = c.executionCtx;
  } catch {
    ec = undefined;
  }
  if (typeof ec?.waitUntil === 'function') ec.waitUntil(p);
  else void p;
}

async function readJson<T>(c: Ctx, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; res: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, res: c.json({ error: 'Invalid JSON' }, 400) };
  }
  const p = schema.safeParse(raw);
  if (!p.success) return { ok: false, res: c.json({ error: p.error.flatten() }, 400) };
  return { ok: true, data: p.data };
}

async function d1UserId(c: Ctx, webUserId: string): Promise<string | null> {
  const map = await c.env.DB.prepare('SELECT d1_user_id FROM web_user_map WHERE web_user_id = ?1')
    .bind(webUserId)
    .first<{ d1_user_id: string }>();
  return map?.d1_user_id ?? null;
}

function connectError(c: Ctx, code: GoogleCalendarConnectErrorCode, error: string, status: 400 | 502 | 503): Response {
  return c.json({ error, code }, status);
}

const userBody = z.object({ webUserId: z.string().min(1).max(128) });

app.post('/status', requireInternal, async (c) => {
  const body = await readJson(c, userBody);
  if (!body.ok) return body.res;
  const userId = await d1UserId(c, body.data.webUserId);
  if (!userId) return c.json({ error: 'User not linked' }, 404);
  c.header('Cache-Control', 'no-store');
  return c.json(await googleCalendarStatus(c.env, userId));
});

const connectBody = userBody.extend({
  code: z.string().min(1).max(2_048),
  /** Must be the redirect URI the web app sent to Google when the user started connecting. */
  redirectUri: z
    .string()
    .url()
    .max(2_048)
    .refine((u) => /^https?:\/\//i.test(u), 'Must be an http(s) URL'),
  /** PKCE verifier matching the challenge sent to Google. */
  codeVerifier: z.string().min(43).max(128).optional(),
});

/**
 * Web OAuth callback: exchanges the authorization code (the client secret lives only here) and stores
 * the refresh token encrypted. Refuses a grant without calendar access (the user can untick it on
 * Google's consent screen) and revokes it, so nothing half-granted is kept.
 */
app.post('/connect', requireInternal, async (c) => {
  const body = await readJson(c, connectBody);
  if (!body.ok) return body.res;
  const userId = await d1UserId(c, body.data.webUserId);
  if (!userId) return c.json({ error: 'User not linked' }, 404);
  const setup = await googleCalendarSetup(c.env);
  if (!setup) {
    return connectError(c, GOOGLE_CALENDAR_UNAVAILABLE_CODE, 'Google Calendar is not set up on this server.', 503);
  }
  const exchanged = await exchangeGoogleAuthorizationCode(setup.client, {
    code: body.data.code,
    redirectUri: body.data.redirectUri,
    codeVerifier: body.data.codeVerifier,
  });
  if (!exchanged.ok) {
    return exchanged.code === 'invalid_grant'
      ? connectError(c, 'invalid_grant', 'Google did not accept this sign-in. Try connecting again.', 400)
      : connectError(c, 'google_error', 'Could not reach Google. Try again in a moment.', 502);
  }
  const revokeGrant = () => {
    const token = exchanged.refreshToken ?? exchanged.accessToken;
    if (token) runInBackground(c, revokeGoogleToken(token));
  };
  if (!grantsEventAccess(exchanged.scope)) {
    revokeGrant();
    return connectError(c, 'scope_missing', 'Paper needs permission to see your calendar events. Connect again and allow it.', 400);
  }
  if (!exchanged.refreshToken) {
    revokeGrant();
    return connectError(c, 'no_refresh_token', 'Google did not let Paper keep access. Try connecting again.', 400);
  }

  const previous = await readGoogleCalendarConnection(c.env.DB, userId);
  await storeGoogleCalendarConnection(c.env.DB, setup.key, {
    userId,
    googleSub: exchanged.googleSub,
    googleEmail: exchanged.googleEmail,
    refreshToken: exchanged.refreshToken,
    scope: exchanged.scope,
  });
  // Switched to another Google account: drop the old account's grant. Not for the same account,
  // where revoking the old token would revoke the new one with it (Google revokes the whole grant).
  if (previous?.google_sub && exchanged.googleSub && previous.google_sub !== exchanged.googleSub) {
    const oldToken = await decryptRefreshToken(setup.key, previous);
    if (oldToken) runInBackground(c, revokeGoogleToken(oldToken));
  }
  return c.json(await googleCalendarStatus(c.env, userId));
});

/**
 * Revokes the grant at Google (best effort) and deletes the connection. Works even when the server
 * lost its Google settings or encryption key, so a connection can always be removed.
 */
app.post('/disconnect', requireInternal, async (c) => {
  const body = await readJson(c, userBody);
  if (!body.ok) return body.res;
  const userId = await d1UserId(c, body.data.webUserId);
  if (!userId) return c.json({ error: 'User not linked' }, 404);
  const row = await readGoogleCalendarConnection(c.env.DB, userId);
  let revoked = false;
  if (row) {
    const token = await decryptRefreshToken(await importByokEncryptionKey(c.env.PAPER_BYOK_ENCRYPTION_KEY), row);
    if (token) revoked = await revokeGoogleToken(token);
    await deleteGoogleCalendarConnection(c.env.DB, userId);
  }
  const result: GoogleCalendarDisconnectResult = { ...(await googleCalendarStatus(c.env, userId)), revoked };
  return c.json(result);
});

export { app as googleCalendarInternalRoutes };
