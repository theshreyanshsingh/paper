import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/auth', () => ({ auth: vi.fn() }));

import { auth } from '@/auth';
import { GET as callbackRoute } from '@/app/api/integrations/google-calendar/callback/route';
import { GET as connectRoute } from '@/app/api/integrations/google-calendar/connect/route';
import { DELETE as disconnectRoute, GET as statusRoute } from '@/app/api/integrations/google-calendar/route';

/**
 * The web half of connecting Google Calendar: the session is mocked, the Worker is a `fetch` stub.
 * Google itself is never called by the web app (the Worker exchanges the code).
 */
const APP = 'https://paper.example';
const CLIENT_ID = 'client-123.apps.googleusercontent.com';

type WorkerCall = { url: string; body: Record<string, unknown> };
let workerCalls: WorkerCall[];
let workerAnswer: (path: string) => Response;

function signIn(webUserId: string | null): void {
  vi.mocked(auth).mockResolvedValue((webUserId ? { user: { id: webUserId } } : null) as never);
}

const connectedStatus = { available: true, connected: true, email: 'ada@example.com', needsReconnect: false, connectedAt: 1 };

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'test-auth-secret-0123456789abcdef');
  vi.stubEnv('AUTH_URL', APP);
  vi.stubEnv('GOOGLE_CALENDAR_CLIENT_ID', CLIENT_ID);
  vi.stubEnv('PAPER_INTERNAL_SECRET', 'test-internal-secret');
  vi.stubEnv('PAPER_API_BASE', 'http://worker.test');
  workerCalls = [];
  workerAnswer = () => Response.json(connectedStatus);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      workerCalls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
      return workerAnswer(new URL(url).pathname);
    })
  );
  signIn('web_ada');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function startConnect(workspaceId = 'ws_1') {
  const res = await connectRoute(new NextRequest(`${APP}/api/integrations/google-calendar/connect?workspaceId=${workspaceId}`));
  const location = new URL(res.headers.get('location') ?? '');
  const cookie = res.cookies.get('paper_gcal_oauth');
  return { res, location, cookie, state: location.searchParams.get('state') ?? '' };
}

function callback(query: Record<string, string>, cookie?: string) {
  const url = new URL(`${APP}/api/integrations/google-calendar/callback`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return callbackRoute(new NextRequest(url, { headers: cookie ? { cookie: `paper_gcal_oauth=${cookie}` } : {} }));
}

describe('connect', () => {
  it('sends the user to Google with a signed state and sets the httpOnly cookie', async () => {
    const { res, location, cookie, state } = await startConnect();
    expect(res.status).toBe(307);
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(location.searchParams.get('redirect_uri')).toBe(`${APP}/api/integrations/google-calendar/callback`);
    expect(location.searchParams.get('access_type')).toBe('offline');
    expect(location.searchParams.get('prompt')).toBe('consent');
    expect(state.split('.')).toHaveLength(3);
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/api/integrations/google-calendar',
      maxAge: 600,
    });
    expect(cookie?.value).not.toBe('');
    expect(workerCalls).toHaveLength(0);
  });

  it('asks to sign in first', async () => {
    signIn(null);
    const { res } = await startConnect();
    expect(res.headers.get('location')).toBe(
      `${APP}/login?callbackUrl=${encodeURIComponent('/w/ws_1/settings?section=integrations')}`
    );
  });

  it('goes back with "unavailable" when this app has no Google client id', async () => {
    vi.stubEnv('GOOGLE_CALENDAR_CLIENT_ID', '');
    const { res } = await startConnect();
    expect(res.headers.get('location')).toBe(`${APP}/w/ws_1/settings?section=integrations&calendar=unavailable`);
  });
});

describe('callback', () => {
  it('hands the code, redirect URI and PKCE verifier to the Worker, then returns to Settings', async () => {
    const { cookie, state } = await startConnect();
    const res = await callback({ code: '4/auth-code', state }, cookie!.value);
    expect(res.headers.get('location')).toBe(`${APP}/w/ws_1/settings?section=integrations&calendar=connected`);
    expect(res.cookies.get('paper_gcal_oauth')).toMatchObject({ value: '', maxAge: 0 });
    expect(workerCalls).toEqual([
      {
        url: 'http://worker.test/v1/internal/google-calendar/connect',
        body: {
          webUserId: 'web_ada',
          code: '4/auth-code',
          redirectUri: `${APP}/api/integrations/google-calendar/callback`,
          codeVerifier: cookie!.value.split('.')[1],
        },
      },
    ]);
  });

  it('refuses a callback without this browser’s cookie (CSRF), and calls nobody', async () => {
    const { state } = await startConnect();
    const res = await callback({ code: '4/attacker-code', state });
    expect(res.headers.get('location')).toBe(`${APP}/w/ws_1/settings?section=integrations&calendar=failed`);
    expect(workerCalls).toHaveLength(0);

    const other = await startConnect();
    await callback({ code: '4/attacker-code', state }, other.cookie!.value);
    expect(workerCalls).toHaveLength(0);
  });

  it('refuses a state issued to someone else', async () => {
    const { cookie, state } = await startConnect();
    signIn('web_mallory');
    const res = await callback({ code: '4/auth-code', state }, cookie!.value);
    expect(res.headers.get('location')).toBe(`${APP}/dashboard`);
    expect(workerCalls).toHaveLength(0);
  });

  it('says so when the user declined on Google', async () => {
    const { cookie, state } = await startConnect();
    const res = await callback({ error: 'access_denied', state }, cookie!.value);
    expect(res.headers.get('location')).toBe(`${APP}/w/ws_1/settings?section=integrations&calendar=denied`);
    expect(workerCalls).toHaveLength(0);
  });

  it('maps Worker refusals to notices', async () => {
    const cases: Array<[Response, string]> = [
      [Response.json({ error: 'x', code: 'scope_missing' }, { status: 400 }), 'scope'],
      [Response.json({ error: 'x', code: 'google_calendar_unavailable' }, { status: 503 }), 'unavailable'],
      [Response.json({ error: 'x', code: 'invalid_grant' }, { status: 400 }), 'failed'],
      [new Response('boom', { status: 500 }), 'failed'],
    ];
    for (const [answer, notice] of cases) {
      workerAnswer = () => answer;
      const { cookie, state } = await startConnect();
      const res = await callback({ code: '4/auth-code', state }, cookie!.value);
      expect(res.headers.get('location')).toBe(`${APP}/w/ws_1/settings?section=integrations&calendar=${notice}`);
    }
  });
});

describe('status and disconnect', () => {
  it('passes the Worker status through, unavailable when this app lacks the client id', async () => {
    expect(await (await statusRoute()).json()).toEqual(connectedStatus);
    expect(workerCalls[0]).toEqual({ url: 'http://worker.test/v1/internal/google-calendar/status', body: { webUserId: 'web_ada' } });
    vi.stubEnv('GOOGLE_CALENDAR_CLIENT_ID', '');
    expect(await (await statusRoute()).json()).toMatchObject({ available: false, connected: true });
  });

  it('disconnects the signed-in user', async () => {
    workerAnswer = () => Response.json({ ...connectedStatus, connected: false, email: null, connectedAt: null, revoked: true });
    const res = await disconnectRoute();
    expect(await res.json()).toMatchObject({ connected: false, revoked: true });
    expect(workerCalls).toEqual([{ url: 'http://worker.test/v1/internal/google-calendar/disconnect', body: { webUserId: 'web_ada' } }]);
  });

  it('requires a session', async () => {
    signIn(null);
    expect((await statusRoute()).status).toBe(401);
    expect((await disconnectRoute()).status).toBe(401);
    expect(workerCalls).toHaveLength(0);
  });
});
