import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignJWT } from 'jose';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { internalRoutes } from './internal';
import { recordingsRoutes } from './recordings';
import { importByokEncryptionKey } from '../lib/byok-crypto';
import { decryptRefreshToken, storeGoogleCalendarConnection } from '../lib/google-calendar';
import type { PaperBindings } from '../types';

/**
 * Google Calendar against a real D1 with every migration applied. Google itself is a fetch stub:
 * these tests cannot reach Google, so the request shapes asserted here are what Paper sends, not
 * what Google accepts. `ws_1` has the owner `u_owner` and the member `u_member`; `u_out` is in `ws_2`.
 */
const SECRET = 'test-internal-secret';
const EXT_SECRET = 'test-extension-jwt-secret';
const CLIENT_ID = 'client-123.apps.googleusercontent.com';
const CLIENT_SECRET = 'GOCSPX-test-client-secret';
const ENCRYPTION_SECRET = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7)));
const REFRESH_TOKEN = '1//refresh-token-for-ada';
const ACCESS_TOKEN = 'ya29.access-token';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';
const GRANTED_SCOPE = `openid ${CALENDAR_SCOPE} https://www.googleapis.com/auth/userinfo.email`;
const T0 = 1_765_000_000;
const MEET = 'https://meet.google.com/abc-defg-hij';

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function run(sql: string, ...binds: unknown[]): Promise<void> {
  await db.prepare(sql).bind(...binds).run();
}

function b64url(s: string): string {
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function idToken(claims: Record<string, unknown>): string {
  return `${b64url('{"alg":"RS256"}')}.${b64url(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT_ID, ...claims }))}.sig`;
}

// ------------------------------------------------------------------------------------------------
// Google stub. Every https request is recorded; Miniflare's own (local) traffic goes to the real fetch.
// ------------------------------------------------------------------------------------------------
const realFetch = globalThis.fetch;
type Call = { url: string; method: string; form: Record<string, string> | null; auth: string | null };
let calls: Call[];
let google: {
  codeExchange: () => Response;
  refresh: () => Response;
  events: () => Response;
  revoke: () => Response;
  unreachable: boolean;
};

function tokenResponse(over: Record<string, unknown> = {}): Response {
  return Response.json({
    access_token: ACCESS_TOKEN,
    expires_in: 3599,
    refresh_token: REFRESH_TOKEN,
    scope: GRANTED_SCOPE,
    token_type: 'Bearer',
    id_token: idToken({ sub: 'google-sub-ada', email: 'Ada@Example.com', email_verified: true }),
    ...over,
  });
}

function eventsResponse(items: unknown[]): () => Response {
  return () => Response.json({ kind: 'calendar#events', items });
}

beforeEach(() => {
  calls = [];
  google = {
    codeExchange: () => tokenResponse(),
    refresh: () => Response.json({ access_token: ACCESS_TOKEN, expires_in: 3599, scope: CALENDAR_SCOPE, token_type: 'Bearer' }),
    events: eventsResponse([]),
    revoke: () => new Response('', { status: 200 }),
    unreachable: false,
  };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('https://')) return realFetch(input, init);
    const body = typeof init?.body === 'string' ? init.body : null;
    const isForm = new Headers(init?.headers).get('Content-Type') === 'application/x-www-form-urlencoded';
    calls.push({
      url,
      method: init?.method ?? 'GET',
      form: body && isForm ? Object.fromEntries(new URLSearchParams(body)) : null,
      auth: new Headers(init?.headers).get('Authorization'),
    });
    if (google.unreachable) throw new TypeError('fetch failed');
    if (url === 'https://oauth2.googleapis.com/token') {
      return new URLSearchParams(body ?? '').get('grant_type') === 'refresh_token' ? google.refresh() : google.codeExchange();
    }
    if (url === 'https://oauth2.googleapis.com/revoke') return google.revoke();
    if (url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events?')) return google.events();
    return new Response('unexpected external call', { status: 599 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  env = {
    DB: db,
    // Only checked for presence by `recordings/start` (nothing is written to R2 there).
    AUDIO_BUCKET: {} as R2Bucket,
    PAPER_INTERNAL_SECRET: SECRET,
    PAPER_EXTENSION_JWT_SECRET: EXT_SECRET,
    PAPER_BYOK_ENCRYPTION_KEY: ENCRYPTION_SECRET,
    GOOGLE_CALENDAR_CLIENT_ID: CLIENT_ID,
    GOOGLE_CALENDAR_CLIENT_SECRET: CLIENT_SECRET,
  } as unknown as PaperBindings;
  for (const t of [
    'google_calendar_connections',
    'recording_calendar_events',
    'recording_participant_invites',
    'recording_shares',
    'recordings',
    'web_user_map',
    'workspace_members',
    'workspaces',
    'organizations',
    'users',
  ]) {
    await run(`DELETE FROM ${t}`);
  }
  for (const id of ['u_owner', 'u_member', 'u_out']) {
    await run(`INSERT INTO users (id, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)`, id, `${id}@example.com`, T0);
    await run(`INSERT INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES (?1, ?2, ?3)`, `web_${id}`, id, T0);
  }
  for (const ws of ['ws_1', 'ws_2']) {
    await run(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?1, ?1, ?1, ?2, ?2)`, `org_${ws}`, T0);
    await run(
      `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?1, ?1, ?3, ?3)`,
      ws,
      `org_${ws}`,
      T0
    );
  }
  for (const [ws, user, role] of [
    ['ws_1', 'u_owner', 'owner'],
    ['ws_1', 'u_member', 'member'],
    ['ws_2', 'u_out', 'owner'],
  ] as const) {
    await run(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`,
      `${ws}:${user}`,
      ws,
      user,
      role,
      T0
    );
  }
});

function call(path: string, body: unknown, headers: Record<string, string> = { 'X-Paper-Internal': SECRET }): Promise<Response> {
  return Promise.resolve(
    internalRoutes.request(
      path,
      { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) },
      env
    )
  );
}

const connectBody = {
  webUserId: 'web_u_owner',
  code: '4/0AY0e-auth-code',
  redirectUri: 'https://paper.example/api/integrations/google-calendar/callback',
  codeVerifier: 'v'.repeat(64),
};

async function connect(userId = 'u_owner'): Promise<void> {
  const key = await importByokEncryptionKey(ENCRYPTION_SECRET);
  await storeGoogleCalendarConnection(db, key!, {
    userId,
    googleSub: 'google-sub-ada',
    googleEmail: 'ada@example.com',
    refreshToken: REFRESH_TOKEN,
    scope: CALENDAR_SCOPE,
  });
}

async function connectionRow(userId = 'u_owner') {
  return db
    .prepare('SELECT user_id, google_sub, google_email, refresh_token_ciphertext, scope, status FROM google_calendar_connections WHERE user_id = ?1')
    .bind(userId)
    .first<{
      user_id: string;
      google_sub: string | null;
      google_email: string | null;
      refresh_token_ciphertext: string;
      scope: string;
      status: string;
    }>();
}

async function status(webUserId = 'web_u_owner') {
  return (await call('/google-calendar/status', { webUserId })).json() as Promise<Record<string, unknown>>;
}

describe('internal route auth', () => {
  it('requires PAPER_INTERNAL_SECRET', async () => {
    for (const path of ['/google-calendar/status', '/google-calendar/connect', '/google-calendar/disconnect']) {
      expect((await call(path, connectBody, {})).status).toBe(401);
      expect((await call(path, connectBody, { 'X-Paper-Internal': 'wrong' })).status).toBe(401);
    }
    expect(calls).toHaveLength(0);
  });

  it('answers 404 for a web user the Worker does not know', async () => {
    expect((await call('/google-calendar/status', { webUserId: 'web_nobody' })).status).toBe(404);
    expect((await call('/google-calendar/connect', { ...connectBody, webUserId: 'web_nobody' })).status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe('status', () => {
  it('is available only with the encryption key and both Google client settings', async () => {
    expect(await status()).toEqual({ available: true, connected: false, email: null, needsReconnect: false, connectedAt: null });
    for (const missing of ['PAPER_BYOK_ENCRYPTION_KEY', 'GOOGLE_CALENDAR_CLIENT_ID', 'GOOGLE_CALENDAR_CLIENT_SECRET'] as const) {
      const saved = env;
      env = { ...env, [missing]: undefined } as PaperBindings;
      expect(await status()).toMatchObject({ available: false, connected: false });
      env = saved;
    }
  });

  it('shows the connected account to its owner only', async () => {
    await connect();
    expect(await status()).toMatchObject({ available: true, connected: true, email: 'ada@example.com', needsReconnect: false });
    expect(await status('web_u_member')).toMatchObject({ connected: false, email: null });
  });
});

describe('connect', () => {
  it('exchanges the code on the Worker and stores the refresh token encrypted, bound to the user', async () => {
    const res = await call('/google-calendar/connect', connectBody);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(REFRESH_TOKEN);
    expect(text).not.toContain(ACCESS_TOKEN);
    expect(JSON.parse(text)).toMatchObject({ available: true, connected: true, email: 'ada@example.com', needsReconnect: false });

    expect(calls).toEqual([
      {
        url: 'https://oauth2.googleapis.com/token',
        method: 'POST',
        auth: null,
        form: {
          grant_type: 'authorization_code',
          code: connectBody.code,
          redirect_uri: connectBody.redirectUri,
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          code_verifier: connectBody.codeVerifier,
        },
      },
    ]);
    const row = await connectionRow();
    expect(row).toMatchObject({ google_sub: 'google-sub-ada', google_email: 'ada@example.com', scope: GRANTED_SCOPE, status: 'active' });
    expect(row!.refresh_token_ciphertext.startsWith('v1.')).toBe(true);
    expect(row!.refresh_token_ciphertext).not.toContain(REFRESH_TOKEN);

    const key = await importByokEncryptionKey(ENCRYPTION_SECRET);
    expect(await decryptRefreshToken(key, row!)).toBe(REFRESH_TOKEN);
    // Copied onto another user's row, the ciphertext does not decrypt (additional data = user id).
    expect(await decryptRefreshToken(key, { ...row!, user_id: 'u_member' })).toBeNull();
  });

  it('says the server is not set up (503) without the key or Google settings, and calls nobody', async () => {
    for (const missing of ['PAPER_BYOK_ENCRYPTION_KEY', 'GOOGLE_CALENDAR_CLIENT_SECRET'] as const) {
      env = { ...env, [missing]: undefined } as PaperBindings;
      const res = await call('/google-calendar/connect', connectBody);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ code: 'google_calendar_unavailable' });
    }
    expect(calls).toHaveLength(0);
    expect(await connectionRow()).toBeNull();
  });

  it('reports a refused or expired code and stores nothing', async () => {
    google.codeExchange = () => Response.json({ error: 'invalid_grant', error_description: 'Bad Request' }, { status: 400 });
    const res = await call('/google-calendar/connect', connectBody);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'invalid_grant' });
    expect(await connectionRow()).toBeNull();
  });

  it('refuses a grant without calendar access, and revokes it', async () => {
    google.codeExchange = () => tokenResponse({ scope: 'openid https://www.googleapis.com/auth/userinfo.email' });
    const res = await call('/google-calendar/connect', connectBody);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'scope_missing' });
    expect(await connectionRow()).toBeNull();
    expect(calls.map((c) => c.url)).toEqual(['https://oauth2.googleapis.com/token', 'https://oauth2.googleapis.com/revoke']);
    expect(calls[1]!.form).toEqual({ token: REFRESH_TOKEN });
  });

  it('refuses a grant without a refresh token', async () => {
    google.codeExchange = () => tokenResponse({ refresh_token: undefined });
    const res = await call('/google-calendar/connect', connectBody);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'no_refresh_token' });
    expect(await connectionRow()).toBeNull();
  });

  it('answers 502 when Google cannot be reached', async () => {
    google.unreachable = true;
    const res = await call('/google-calendar/connect', connectBody);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: 'google_error' });
  });

  it('clears "reconnect" on a new connection, and revokes the old grant only when the account changed', async () => {
    await connect();
    await run(`UPDATE google_calendar_connections SET status = 'reconnect' WHERE user_id = 'u_owner'`);
    const same = await call('/google-calendar/connect', connectBody);
    expect(await same.json()).toMatchObject({ connected: true, needsReconnect: false });
    expect(calls.map((c) => c.url)).toEqual(['https://oauth2.googleapis.com/token']);

    calls.length = 0;
    google.codeExchange = () =>
      tokenResponse({ refresh_token: '1//other-account', id_token: idToken({ sub: 'google-sub-grace', email: 'grace@example.com' }) });
    const other = await call('/google-calendar/connect', connectBody);
    expect(await other.json()).toMatchObject({ connected: true, email: 'grace@example.com' });
    expect(calls.map((c) => c.url)).toEqual(['https://oauth2.googleapis.com/token', 'https://oauth2.googleapis.com/revoke']);
    expect(calls[1]!.form).toEqual({ token: REFRESH_TOKEN });
  });

  it('ignores an ID token issued to another client (no email shown)', async () => {
    google.codeExchange = () => tokenResponse({ id_token: idToken({ aud: 'someone-else', sub: 'x', email: 'x@example.com' }) });
    expect(await (await call('/google-calendar/connect', connectBody)).json()).toMatchObject({ connected: true, email: null });
  });
});

describe('disconnect', () => {
  it('revokes the token at Google and deletes the connection', async () => {
    await connect();
    const res = await call('/google-calendar/disconnect', { webUserId: 'web_u_owner' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ available: true, connected: false, email: null, needsReconnect: false, connectedAt: null, revoked: true });
    expect(calls).toEqual([{ url: 'https://oauth2.googleapis.com/revoke', method: 'POST', auth: null, form: { token: REFRESH_TOKEN } }]);
    expect(await connectionRow()).toBeNull();
  });

  it('still deletes the connection when Google does not confirm the revoke', async () => {
    await connect();
    google.revoke = () => new Response('oops', { status: 503 });
    expect(await (await call('/google-calendar/disconnect', { webUserId: 'web_u_owner' })).json()).toMatchObject({
      connected: false,
      revoked: false,
    });
    expect(await connectionRow()).toBeNull();
  });

  it('works without the encryption key (deletes, cannot revoke)', async () => {
    await connect();
    env = { ...env, PAPER_BYOK_ENCRYPTION_KEY: undefined } as PaperBindings;
    expect(await (await call('/google-calendar/disconnect', { webUserId: 'web_u_owner' })).json()).toMatchObject({
      available: false,
      connected: false,
      revoked: false,
    });
    expect(calls).toHaveLength(0);
    expect(await connectionRow()).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------
// Recording start
// ------------------------------------------------------------------------------------------------

async function extToken(userId: string, workspaceId = 'ws_1'): Promise<string> {
  return new SignJWT({ wuid: `web_${userId}`, email: `${userId}@example.com`, wid: workspaceId, typ: 'paper_ext_v1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(EXT_SECRET));
}

/** Starts a recording with a fake `executionCtx`, then waits for its background work. */
async function startRecording(body: Record<string, unknown>, userId = 'u_owner'): Promise<{ status: number; recordingId: string }> {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => {}, props: {} };
  const res = await recordingsRoutes.request(
    '/workspaces/ws_1/recordings/start',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${await extToken(userId)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ captureMode: 'audio', sourceType: 'tab', ...body }),
    },
    env,
    ctx as unknown as ExecutionContext
  );
  await Promise.all(pending);
  const json = (await res.json()) as { recordingId?: string };
  return { status: res.status, recordingId: json.recordingId ?? '' };
}

async function recording(id: string) {
  return db.prepare('SELECT title FROM recordings WHERE id = ?1').bind(id).first<{ title: string | null }>();
}

async function storedEvent(id: string) {
  return db
    .prepare('SELECT event_id, summary, attendees_json, matched_by FROM recording_calendar_events WHERE recording_id = ?1')
    .bind(id)
    .first<{ event_id: string; summary: string | null; attendees_json: string; matched_by: string }>();
}

function inProgressEvent(over: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Date.now();
  return {
    id: 'gcal_evt_1',
    status: 'confirmed',
    summary: 'Design review',
    start: { dateTime: new Date(now - 5 * 60_000).toISOString() },
    end: { dateTime: new Date(now + 25 * 60_000).toISOString() },
    hangoutLink: MEET,
    attendees: [
      { email: 'u_owner@example.com', self: true, responseStatus: 'accepted', organizer: true },
      { email: 'Grace@Partner.example', displayName: 'Grace Hopper', responseStatus: 'tentative' },
      { email: 'c_room@resource.calendar.google.com', displayName: 'Room 4B', resource: true },
    ],
    ...over,
  };
}

describe('recording start', () => {
  it('does nothing (and calls nobody) for a user without a connection', async () => {
    google.events = eventsResponse([inProgressEvent()]);
    const { status: code, recordingId } = await startRecording({ sourceUrl: MEET, title: null });
    expect(code).toBe(200);
    expect(calls).toHaveLength(0);
    expect(await recording(recordingId)).toEqual({ title: null });
    expect(await storedEvent(recordingId)).toBeNull();
  });

  it('names an untitled recording after the event and stores the attendees, never inviting them', async () => {
    await connect();
    google.events = eventsResponse([inProgressEvent()]);
    const { status: code, recordingId } = await startRecording({ sourceUrl: `${MEET}?authuser=0`, title: null, sourceTabTitle: 'Meet - abc-defg-hij' });
    expect(code).toBe(200);
    expect(await recording(recordingId)).toEqual({ title: 'Design review' });
    const stored = await storedEvent(recordingId);
    expect(stored).toMatchObject({ event_id: 'gcal_evt_1', summary: 'Design review', matched_by: 'meet' });
    expect(JSON.parse(stored!.attendees_json)).toEqual([
      { name: null, email: 'u_owner@example.com', responseStatus: 'accepted', organizer: true },
      { name: 'Grace Hopper', email: 'grace@partner.example', responseStatus: 'tentative', organizer: false },
    ]);

    // Display only: no participant invites (which would grant access and send email), no email sent.
    expect(await db.prepare('SELECT COUNT(*) AS n FROM recording_participant_invites').first<{ n: number }>()).toEqual({ n: 0 });
    expect(calls.map((c) => new URL(c.url).host)).toEqual(['oauth2.googleapis.com', 'www.googleapis.com']);

    // Refresh with the stored token, then list primary-calendar events from 1 h before to 1 h after now.
    expect(calls[0]!.form).toEqual({
      grant_type: 'refresh_token',
      refresh_token: REFRESH_TOKEN,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
    });
    const list = new URL(calls[1]!.url);
    expect(calls[1]!.auth).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(list.searchParams.get('singleEvents')).toBe('true');
    expect(list.searchParams.get('orderBy')).toBe('startTime');
    const span = Date.parse(list.searchParams.get('timeMax')!) - Date.parse(list.searchParams.get('timeMin')!);
    expect(span).toBe(2 * 60 * 60 * 1000);
    expect(Math.abs(Date.parse(list.searchParams.get('timeMin')!) + 60 * 60 * 1000 - Date.now())).toBeLessThan(60_000);
  });

  it('never replaces a title the user typed, but still keeps the attendees', async () => {
    await connect();
    google.events = eventsResponse([inProgressEvent()]);
    const { recordingId } = await startRecording({ sourceUrl: MEET, title: 'My own notes' });
    expect(await recording(recordingId)).toEqual({ title: 'My own notes' });
    expect(await storedEvent(recordingId)).toMatchObject({ summary: 'Design review' });
  });

  it('treats a blank typed title as no title', async () => {
    await connect();
    google.events = eventsResponse([inProgressEvent()]);
    const { recordingId } = await startRecording({ sourceUrl: MEET, title: '   ' });
    expect(await recording(recordingId)).toEqual({ title: 'Design review' });
  });

  it('keeps the calendar title when jobs later suggest an AI title', async () => {
    await connect();
    google.events = eventsResponse([inProgressEvent()]);
    const { recordingId } = await startRecording({ sourceUrl: MEET });
    // Finalized (as the recorder's Stop does): complete-stt never publishes over `uploading`.
    await run(`UPDATE recordings SET status = 'processing' WHERE id = ?1`, recordingId);
    const done = await call('/recording/complete-stt', {
      recordingId,
      transcriptMarkdown: '## Transcript',
      suggestedTitle: 'Discussion about quarterly budget',
    });
    expect(done.status).toBe(200);
    expect(await recording(recordingId)).toEqual({ title: 'Design review' });

    // Without a calendar match the AI title still fills an empty title, as before.
    await run(`DELETE FROM google_calendar_connections`);
    const plain = await startRecording({ sourceUrl: MEET });
    await run(`UPDATE recordings SET status = 'processing' WHERE id = ?1`, plain.recordingId);
    await call('/recording/complete-stt', {
      recordingId: plain.recordingId,
      transcriptMarkdown: '## Transcript',
      suggestedTitle: 'Discussion about quarterly budget',
    });
    expect(await recording(plain.recordingId)).toEqual({ title: 'Discussion about quarterly budget' });
  });

  it('marks the connection for reconnecting when Google says invalid_grant, and stops calling Google', async () => {
    await connect();
    google.refresh = () => Response.json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, { status: 400 });
    const first = await startRecording({ sourceUrl: MEET });
    expect(first.status).toBe(200);
    expect((await connectionRow())?.status).toBe('reconnect');
    expect(await status()).toMatchObject({ connected: true, needsReconnect: true });
    expect(await storedEvent(first.recordingId)).toBeNull();

    calls.length = 0;
    expect((await startRecording({ sourceUrl: MEET })).status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it('starts normally when Google is down or erroring, without marking the connection', async () => {
    await connect();
    google.unreachable = true;
    const down = await startRecording({ sourceUrl: MEET });
    expect(down.status).toBe(200);
    expect(await recording(down.recordingId)).toEqual({ title: null });

    google.unreachable = false;
    google.events = () => Response.json({ error: { code: 403, message: 'Calendar API has not been used' } }, { status: 403 });
    const forbidden = await startRecording({ sourceUrl: MEET });
    expect(forbidden.status).toBe(200);
    expect(await storedEvent(forbidden.recordingId)).toBeNull();

    google.events = eventsResponse([inProgressEvent()]);
    google.refresh = () => Response.json({ error: 'invalid_client' }, { status: 401 });
    expect((await startRecording({ sourceUrl: MEET })).status).toBe(200);
    expect((await connectionRow())?.status).toBe('active');
  });

  it('stores nothing when no event fits', async () => {
    await connect();
    google.events = eventsResponse([inProgressEvent({ hangoutLink: 'https://meet.google.com/zzz-zzzz-zzz' })]);
    const { recordingId } = await startRecording({ sourceUrl: MEET });
    expect(await storedEvent(recordingId)).toBeNull();
    expect(await recording(recordingId)).toEqual({ title: null });
  });

  it('is skipped on a server without the Google settings', async () => {
    await connect();
    env = { ...env, GOOGLE_CALENDAR_CLIENT_SECRET: undefined } as PaperBindings;
    google.events = eventsResponse([inProgressEvent()]);
    expect((await startRecording({ sourceUrl: MEET })).status).toBe(200);
    expect(calls).toHaveLength(0);
  });
});

describe('recording lookup', () => {
  async function lookup(webUserId: string, recordingId: string) {
    return call('/recording/lookup', { webUserId, workspaceId: 'ws_1', recordingId });
  }

  it('shows the event to the recorder and to workspace members who can see the recording', async () => {
    await connect();
    google.events = eventsResponse([inProgressEvent()]);
    const { recordingId } = await startRecording({ sourceUrl: MEET });

    const expected = {
      title: 'Design review',
      attendees: [
        { name: null, email: 'u_owner@example.com', responseStatus: 'accepted', organizer: true },
        { name: 'Grace Hopper', email: 'grace@partner.example', responseStatus: 'tentative', organizer: false },
      ],
    };
    expect(((await (await lookup('web_u_owner', recordingId)).json()) as { calendarEvent: unknown }).calendarEvent).toEqual(expected);

    // Not shared yet: the member cannot see the recording at all.
    expect((await lookup('web_u_member', recordingId)).status).toBe(404);
    await run(
      `INSERT INTO recording_shares (id, recording_id, workspace_id, shared_with_user_id, created_at) VALUES ('s1', ?1, 'ws_1', 'u_member', ?2)`,
      recordingId,
      T0
    );
    expect(((await (await lookup('web_u_member', recordingId)).json()) as { calendarEvent: unknown }).calendarEvent).toEqual(expected);

    // Shared with someone outside the workspace: they see the recording, not the attendee list.
    await run(
      `INSERT INTO recording_shares (id, recording_id, workspace_id, shared_with_user_id, created_at) VALUES ('s2', ?1, 'ws_1', 'u_out', ?2)`,
      recordingId,
      T0
    );
    const outside = await lookup('web_u_out', recordingId);
    expect(outside.status).toBe(200);
    expect(((await outside.json()) as { calendarEvent: unknown }).calendarEvent).toBeNull();
  });

  it('is null for a recording without a calendar event', async () => {
    const { recordingId } = await startRecording({ sourceUrl: MEET });
    expect(((await (await lookup('web_u_owner', recordingId)).json()) as { calendarEvent: unknown }).calendarEvent).toBeNull();
  });
});
