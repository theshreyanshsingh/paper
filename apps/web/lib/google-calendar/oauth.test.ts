import { base64url, SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createGoogleCalendarOAuthState,
  googleCalendarAuthorizationUrl,
  googleCalendarRedirectUri,
  GOOGLE_CALENDAR_STATE_TTL_SEC,
  safeWorkspaceId,
  settingsPathWithNotice,
  verifyGoogleCalendarOAuthState,
} from '@/lib/google-calendar/oauth';

const SECRET = 'test-auth-secret-0123456789abcdef';
const T0 = 1_765_800_000;

afterEach(() => {
  vi.unstubAllEnvs();
});

async function start(over: { webUserId?: string; workspaceId?: string | null; secret?: string; nowSec?: number } = {}) {
  return createGoogleCalendarOAuthState({
    webUserId: over.webUserId ?? 'web_ada',
    workspaceId: over.workspaceId === undefined ? 'ws_1' : over.workspaceId,
    secret: over.secret ?? SECRET,
    nowSec: over.nowSec ?? T0,
  });
}

function verify(
  s: { state: string; cookieValue: string },
  over: { webUserId?: string; cookieValue?: string | null; secret?: string; nowSec?: number; state?: string | null } = {}
) {
  return verifyGoogleCalendarOAuthState({
    state: over.state === undefined ? s.state : over.state,
    cookieValue: over.cookieValue === undefined ? s.cookieValue : over.cookieValue,
    webUserId: over.webUserId ?? 'web_ada',
    secret: over.secret ?? SECRET,
    nowSec: over.nowSec ?? T0 + 30,
  });
}

describe('OAuth state', () => {
  it('verifies for the same user and browser, and hands back the workspace and PKCE verifier', async () => {
    const s = await start();
    const [nonce, verifier] = s.cookieValue.split('.');
    expect(nonce && verifier).toBeTruthy();
    expect(s.state).not.toContain(verifier!);
    const challenge = base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier!))));
    expect(s.codeChallenge).toBe(challenge);
    expect(await verify(s)).toEqual({ ok: true, workspaceId: 'ws_1', codeVerifier: verifier });
  });

  it('uses a fresh nonce and verifier every time', async () => {
    const a = await start();
    const b = await start();
    expect(a.cookieValue).not.toBe(b.cookieValue);
    expect(a.state).not.toBe(b.state);
  });

  it('expires after 10 minutes (still pointing back to the workspace)', async () => {
    const s = await start();
    expect((await verify(s, { nowSec: T0 + GOOGLE_CALENDAR_STATE_TTL_SEC - 1 })).ok).toBe(true);
    expect(await verify(s, { nowSec: T0 + GOOGLE_CALENDAR_STATE_TTL_SEC + 1 })).toEqual({
      ok: false,
      reason: 'expired',
      workspaceId: 'ws_1',
    });
  });

  it('is bound to the signed-in user', async () => {
    const s = await start();
    expect(await verify(s, { webUserId: 'web_mallory' })).toEqual({ ok: false, reason: 'wrong_user', workspaceId: null });
    // An expired state of someone else's says nothing about where to go.
    expect(await verify(s, { webUserId: 'web_mallory', nowSec: T0 + 3600 })).toEqual({
      ok: false,
      reason: 'invalid',
      workspaceId: null,
    });
  });

  it('is bound to the browser that started it (cookie nonce)', async () => {
    const s = await start();
    const other = await start();
    expect(await verify(s, { cookieValue: null })).toMatchObject({ ok: false, reason: 'cookie_mismatch' });
    expect(await verify(s, { cookieValue: other.cookieValue })).toMatchObject({ ok: false, reason: 'cookie_mismatch' });
    expect(await verify(s, { cookieValue: `${s.cookieValue}.extra` })).toMatchObject({ ok: false, reason: 'cookie_mismatch' });
    const [nonce] = s.cookieValue.split('.');
    expect(await verify(s, { cookieValue: `${nonce}.` })).toMatchObject({ ok: false, reason: 'cookie_mismatch' });
  });

  it('rejects a missing, tampered, foreign or differently-signed state', async () => {
    const s = await start();
    expect(await verify(s, { state: null })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await verify(s, { state: 'not-a-jwt' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await verify(s, { secret: 'another-secret' })).toMatchObject({ ok: false, reason: 'invalid' });

    const [h, p, sig] = s.state.split('.');
    const payload = JSON.parse(new TextDecoder().decode(base64url.decode(p!))) as Record<string, unknown>;
    const forged = `${h}.${base64url.encode(JSON.stringify({ ...payload, sub: 'web_mallory' }))}.${sig}`;
    expect(await verify(s, { state: forged, webUserId: 'web_mallory' })).toMatchObject({ ok: false, reason: 'invalid' });

    // A token signed with AUTH_SECRET itself (e.g. by another feature) is not a state.
    const raw = await new SignJWT({ n: s.cookieValue.split('.')[0] })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('web_ada')
      .setExpirationTime(T0 + 600)
      .sign(new TextEncoder().encode(SECRET));
    expect(await verify(s, { state: raw })).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('carries no workspace when none was given', async () => {
    const s = await start({ workspaceId: null });
    expect(await verify(s)).toMatchObject({ ok: true, workspaceId: null });
  });
});

describe('Google authorization URL', () => {
  it('asks for read-only calendar events plus email, offline access and the consent screen, with PKCE', () => {
    const url = new URL(
      googleCalendarAuthorizationUrl({
        clientId: 'client-123.apps.googleusercontent.com',
        redirectUri: 'https://paper.example/api/integrations/google-calendar/callback',
        state: 'state-jwt',
        codeChallenge: 'challenge',
      })
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-123.apps.googleusercontent.com',
      redirect_uri: 'https://paper.example/api/integrations/google-calendar/callback',
      response_type: 'code',
      scope: 'openid email https://www.googleapis.com/auth/calendar.events.readonly',
      access_type: 'offline',
      prompt: 'consent',
      state: 'state-jwt',
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
    });
  });

  it('builds the redirect URI from AUTH_URL, else the request origin', () => {
    vi.stubEnv('AUTH_URL', 'https://paper.example/');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
    expect(googleCalendarRedirectUri('http://10.0.0.5:3000/api/integrations/google-calendar/connect')).toBe(
      'https://paper.example/api/integrations/google-calendar/callback'
    );
    vi.stubEnv('AUTH_URL', '');
    expect(googleCalendarRedirectUri('http://localhost:3000/api/integrations/google-calendar/connect?x=1')).toBe(
      'http://localhost:3000/api/integrations/google-calendar/callback'
    );
  });
});

describe('return path', () => {
  it('only accepts workspace ids that are safe in a path', () => {
    expect(safeWorkspaceId('ws_1-A')).toBe('ws_1-A');
    for (const bad of ['', '../admin', 'a/b', '%2F', 'ws 1', 'x'.repeat(129), null, 42]) {
      expect(safeWorkspaceId(bad)).toBeNull();
    }
  });

  it('lands on Settings → Integrations with the notice, or the dashboard without a workspace', () => {
    expect(settingsPathWithNotice('ws_1', 'connected')).toBe('/w/ws_1/settings?section=integrations&calendar=connected');
    expect(settingsPathWithNotice(null, 'failed')).toBe('/dashboard');
  });
});
