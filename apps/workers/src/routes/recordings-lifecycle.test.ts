import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { recordingsRoutes } from './recordings';
import { reconcileRecordings } from '../lib/recording-reconcile';
import { isTenMinuteTick } from '../index';
import type { PaperBindings } from '../types';

/**
 * Recorder liveness, interrupted finalize, late finalize and marked moments, against a real D1 with
 * all migrations. No `PAPER_ENQUEUE_BASE_URL`, so nothing reaches a jobs queue.
 */
const EXT_SECRET = 'test-extension-jwt-secret';
const T0 = 1_765_000_000;

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
  env = {
    DB: db,
    // Part uploads only need `put` to succeed.
    AUDIO_BUCKET: { put: async () => null } as unknown as R2Bucket,
    PAPER_INTERNAL_SECRET: 'test-internal-secret',
    PAPER_EXTENSION_JWT_SECRET: EXT_SECRET,
    PAPER_APP_URL: 'https://paper.example',
  };
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function run(sql: string, ...binds: unknown[]): Promise<void> {
  await db
    .prepare(sql)
    .bind(...binds)
    .run();
}

const nowSec = (): number => Math.floor(Date.now() / 1000);

beforeEach(async () => {
  for (const t of ['recording_moments', 'recording_parts', 'recordings', 'workspace_members', 'workspaces', 'organizations', 'users']) {
    await run(`DELETE FROM ${t}`);
  }
  for (const id of ['u_rec', 'u_other']) {
    await run(`INSERT INTO users (id, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)`, id, `${id}@example.com`, T0);
  }
  await run(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('org_a', 'a', 'a', ?1, ?1)`, T0);
  await run(
    `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES ('ws_a', 'org_a', 'a', 'a', ?1, ?1)`,
    T0
  );
  for (const u of ['u_rec', 'u_other']) {
    await run(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, 'ws_a', ?2, 'member', ?3)`,
      `ws_a:${u}`,
      u,
      T0
    );
  }
});

async function token(userId: string): Promise<string> {
  return new SignJWT({ wuid: `web_${userId}`, email: `${userId}@example.com`, wid: 'ws_a', typ: 'paper_ext_v1' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(EXT_SECRET));
}

async function post(path: string, body: unknown, userId = 'u_rec'): Promise<Response> {
  return recordingsRoutes.request(
    path,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${await token(userId)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    env
  );
}

type Rec = {
  status: string;
  client_seen_at: number | null;
  uploaded_parts: number;
  expected_parts: number | null;
  started_at: number | null;
  ended_at: number | null;
};

async function insertRecording(
  id: string,
  opts: { status?: string; uploadedParts?: number; updatedAt?: number; clientSeenAt?: number | null; startedAt?: number; endedAt?: number | null; expectedParts?: number | null }
): Promise<void> {
  const now = nowSec();
  await run(
    `INSERT INTO recordings (id, workspace_id, user_id, capture_mode, status, r2_prefix, uploaded_parts, expected_parts, started_at, ended_at, created_at, updated_at, client_seen_at)
     VALUES (?1, 'ws_a', 'u_rec', 'audio', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    id,
    opts.status ?? 'uploading',
    `recordings/ws_a/${id}`,
    opts.uploadedParts ?? 0,
    opts.expectedParts ?? null,
    opts.startedAt ?? now - 600,
    opts.endedAt ?? null,
    now - 600,
    opts.updatedAt ?? now,
    opts.clientSeenAt === undefined ? null : opts.clientSeenAt
  );
}

async function putPart(id: string, part: number): Promise<Response> {
  return recordingsRoutes.request(
    `/workspaces/ws_a/recordings/${id}/parts/${part}`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${await token('u_rec')}`, 'Content-Type': 'video/webm' },
      body: new Uint8Array([26, 69, 223, 163, 1, 2, 3]),
    },
    env
  );
}

async function autoFinalizedAt(id: string): Promise<number | null> {
  const row = await db
    .prepare('SELECT auto_finalized_at FROM recordings WHERE id = ?1')
    .bind(id)
    .first<{ auto_finalized_at: number | null }>();
  return row?.auto_finalized_at ?? null;
}

async function rec(id: string): Promise<Rec> {
  const row = await db
    .prepare('SELECT status, client_seen_at, uploaded_parts, expected_parts, started_at, ended_at FROM recordings WHERE id = ?1')
    .bind(id)
    .first<Rec>();
  if (!row) throw new Error(`no recording ${id}`);
  return row;
}

describe('recorder heartbeat', () => {
  it('marks a live recording as seen, and only for its owner', async () => {
    await insertRecording('r1', {});
    const res = await post('/workspaces/ws_a/recordings/r1/heartbeat', {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: 'uploading' });
    expect((await rec('r1')).client_seen_at).toBeGreaterThanOrEqual(nowSec() - 2);

    const other = await post('/workspaces/ws_a/recordings/r1/heartbeat', {}, 'u_other');
    expect(other.status).toBe(404);
  });

  it('does not touch a recording that is no longer uploading', async () => {
    await insertRecording('r2', { status: 'processing', uploadedParts: 2 });
    const res = await post('/workspaces/ws_a/recordings/r2/heartbeat', {});
    expect(await res.json()).toEqual({ ok: true, status: 'processing' });
    expect((await rec('r2')).client_seen_at).toBeNull();
  });
});

describe('interrupted finalize (browser quitting)', () => {
  it('waits when no part arrived yet', async () => {
    await insertRecording('r3', { clientSeenAt: nowSec() });
    const res = await post('/workspaces/ws_a/recordings/r3/finalize', { expectedParts: 4, interrupted: true });
    expect(await res.json()).toEqual({ ok: true, deferred: true });
    expect((await rec('r3')).status).toBe('uploading');
  });

  it('finalizes with the parts that arrived, not the ones still queued in the browser', async () => {
    await insertRecording('r4', { uploadedParts: 3, clientSeenAt: nowSec() });
    const now = nowSec();
    const res = await post('/workspaces/ws_a/recordings/r4/finalize', {
      expectedParts: 5,
      interrupted: true,
      captureStartedAtSec: now - 100,
      captureEndedAtSec: now,
    });
    expect(res.status).toBe(200);
    const r = await rec('r4');
    expect(r.status).toBe('ready'); // no jobs queue configured in tests: parts are kept, row completes
    expect(r.expected_parts).toBe(3);
  });
});

describe('finalize after the recording was finalized without the extension', () => {
  it('widens the guessed end time and part count when the extension comes back', async () => {
    const now = nowSec();
    await insertRecording('r5', {
      status: 'processing',
      uploadedParts: 6,
      expectedParts: 3,
      startedAt: now - 120,
      endedAt: now - 60,
    });
    const res = await post('/workspaces/ws_a/recordings/r5/finalize', {
      expectedParts: 6,
      captureStartedAtSec: now - 120,
      captureEndedAtSec: now - 2,
    });
    expect(await res.json()).toEqual({ ok: true, alreadyFinalized: true });
    const r = await rec('r5');
    expect(r.ended_at).toBe(now - 2);
    expect(r.expected_parts).toBe(6);
    expect(r.status).toBe('processing');
  });

  it('leaves a normally finalized recording alone when finalize is resent', async () => {
    const now = nowSec();
    await insertRecording('r6', {
      status: 'ready',
      uploadedParts: 3,
      expectedParts: 3,
      startedAt: now - 60,
      endedAt: now - 1,
      updatedAt: now - 30,
    });
    await post('/workspaces/ws_a/recordings/r6/finalize', {
      expectedParts: 3,
      captureStartedAtSec: now - 60,
      captureEndedAtSec: now - 1,
    });
    const r = await rec('r6');
    expect(r.status).toBe('ready');
    expect(r.ended_at).toBe(now - 1);
  });
});

describe('marked moments', () => {
  it('stores moments once, however often finalize is sent', async () => {
    await insertRecording('r7', { uploadedParts: 2 });
    const moments = [
      { id: 'mom_aaaaaaaa', offsetMs: 12_000, label: '  Decision  ' },
      { id: 'mom_bbbbbbbb', offsetMs: 30_500 },
    ];
    await post('/workspaces/ws_a/recordings/r7/finalize', { expectedParts: 2, moments });
    await post('/workspaces/ws_a/recordings/r7/finalize', { expectedParts: 2, moments });
    const rows = await db
      .prepare('SELECT id, offset_ms, label FROM recording_moments WHERE recording_id = ?1 ORDER BY offset_ms')
      .bind('r7')
      .all<{ id: string; offset_ms: number; label: string | null }>();
    expect(rows.results).toEqual([
      { id: 'mom_aaaaaaaa', offset_ms: 12_000, label: 'Decision' },
      { id: 'mom_bbbbbbbb', offset_ms: 30_500, label: null },
    ]);
  });

  it('rejects malformed moment ids', async () => {
    await insertRecording('r8', { uploadedParts: 1 });
    const res = await post('/workspaces/ws_a/recordings/r8/finalize', {
      expectedParts: 1,
      moments: [{ id: "x'; DROP", offsetMs: 1 }],
    });
    expect(res.status).toBe(400);
  });
});

describe('reconcile of quiet recorders', () => {
  it('finalizes a heartbeat recorder that went quiet for 3 minutes, using its last sign of life', async () => {
    const now = nowSec();
    await insertRecording('q1', { uploadedParts: 4, updatedAt: now - 400, clientSeenAt: now - 200 });
    await reconcileRecordings(env);
    const r = await rec('q1');
    expect(r.status).toBe('processing');
    expect(r.ended_at).toBe(now - 200);
    expect(r.expected_parts).toBe(4);
  });

  it('leaves a paused recorder alone while its heartbeat is fresh', async () => {
    const now = nowSec();
    await insertRecording('q2', { uploadedParts: 4, updatedAt: now - 1800, clientSeenAt: now - 20 });
    await reconcileRecordings(env);
    expect((await rec('q2')).status).toBe('uploading');
  });

  it('keeps the 2-hour rule for older extensions without a heartbeat', async () => {
    const now = nowSec();
    await insertRecording('q3', { uploadedParts: 4, updatedAt: now - 600 });
    await insertRecording('q4', { uploadedParts: 4, updatedAt: now - 3 * 60 * 60 });
    await reconcileRecordings(env);
    expect((await rec('q3')).status).toBe('uploading');
    expect((await rec('q4')).status).toBe('processing');
  });

  it('fails a quiet recorder that never uploaded audio', async () => {
    const now = nowSec();
    await insertRecording('q5', { uploadedParts: 0, updatedAt: now - 400, clientSeenAt: now - 300 });
    await reconcileRecordings(env);
    expect((await rec('q5')).status).toBe('failed');
  });
});

describe('cron cadence', () => {
  it('runs the slower jobs on the 10-minute marks only', () => {
    expect(isTenMinuteTick(Date.UTC(2026, 0, 1, 12, 0))).toBe(true);
    expect(isTenMinuteTick(Date.UTC(2026, 0, 1, 12, 30))).toBe(true);
    expect(isTenMinuteTick(Date.UTC(2026, 0, 1, 12, 31))).toBe(false);
    expect(isTenMinuteTick(Date.UTC(2026, 0, 1, 12, 9))).toBe(false);
  });
});

describe('a recorder that comes back after an early finish', () => {
  it('reopens a recording the reconciler finished while the recorder was offline, on its next heartbeat', async () => {
    const now = nowSec();
    await insertRecording('rb1', { uploadedParts: 4, updatedAt: now - 400, clientSeenAt: now - 400 });
    await reconcileRecordings(env);
    expect((await rec('rb1')).status).toBe('processing');
    expect(await autoFinalizedAt('rb1')).toBeGreaterThanOrEqual(now);

    const res = await post('/workspaces/ws_a/recordings/rb1/heartbeat', {});
    expect(await res.json()).toEqual({ ok: true, status: 'uploading', reopened: true });
    const r = await rec('rb1');
    expect(r.status).toBe('uploading');
    expect(r.ended_at).toBeNull();
    expect(r.client_seen_at).toBeGreaterThanOrEqual(now);
    expect(await autoFinalizedAt('rb1')).toBeNull();
  });

  it('reopens instead of re-merging when a part arrives, and the merge for the early finish is ignored', async () => {
    const now = nowSec();
    await insertRecording('rb2', { uploadedParts: 2, updatedAt: now - 400, clientSeenAt: now - 400 });
    await reconcileRecordings(env);
    expect((await rec('rb2')).status).toBe('processing');

    expect((await putPart('rb2', 7)).status).toBe(200);
    expect((await rec('rb2')).status).toBe('uploading');
  });

  it('reopens after the unload beacon when the restarted browser uploads the rest, then finalizes normally', async () => {
    const now = nowSec();
    await insertRecording('rb3', { uploadedParts: 2, clientSeenAt: now });
    await post('/workspaces/ws_a/recordings/rb3/finalize', {
      expectedParts: 3,
      interrupted: true,
      captureStartedAtSec: now - 60,
      captureEndedAtSec: now,
    });
    expect((await rec('rb3')).status).toBe('ready');
    expect(await autoFinalizedAt('rb3')).not.toBeNull();

    expect((await putPart('rb3', 2)).status).toBe(200);
    expect((await rec('rb3')).status).toBe('uploading');

    const done = await post('/workspaces/ws_a/recordings/rb3/finalize', {
      expectedParts: 1,
      captureStartedAtSec: now - 60,
      captureEndedAtSec: now + 5,
    });
    expect(done.status).toBe(200);
    const r = await rec('rb3');
    expect(r.status).toBe('ready');
    expect(r.ended_at).toBe(now + 5);
    expect(await autoFinalizedAt('rb3')).toBeNull();
  });

  it('stays finished once the recorder itself finalized', async () => {
    const now = nowSec();
    await insertRecording('rb4', { uploadedParts: 3, updatedAt: now - 400, clientSeenAt: now - 400 });
    await reconcileRecordings(env);
    await post('/workspaces/ws_a/recordings/rb4/finalize', {
      expectedParts: 3,
      captureStartedAtSec: now - 500,
      captureEndedAtSec: now - 400,
    });
    expect(await autoFinalizedAt('rb4')).toBeNull();
    const res = await post('/workspaces/ws_a/recordings/rb4/heartbeat', {});
    expect(await res.json()).toEqual({ ok: true, status: 'processing' });
  });

  it('keeps re-merging late parts for older extensions (no heartbeat)', async () => {
    const now = nowSec();
    await insertRecording('rb5', { uploadedParts: 2, updatedAt: now - 3 * 3600 });
    await reconcileRecordings(env);
    await run(`UPDATE recordings SET status = 'ready' WHERE id = 'rb5'`);
    expect((await putPart('rb5', 5)).status).toBe(200);
    expect((await rec('rb5')).status).toBe('processing');
  });

  it('never publishes a merge over a reopened recording', async () => {
    const { internalRoutes } = await import('./internal');
    await insertRecording('rb6', { uploadedParts: 2, clientSeenAt: nowSec() });
    const res = await internalRoutes.request(
      '/recording/complete-stt',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': 'test-internal-secret' },
        body: JSON.stringify({ recordingId: 'rb6', transcriptMarkdown: '## Partial' }),
      },
      env
    );
    expect(await res.json()).toEqual({ ok: true, superseded: true });
    expect((await rec('rb6')).status).toBe('uploading');
  });
});

describe('marked moments near the cap', () => {
  it('fills the room left with new moments when a resend repeats the stored ones', async () => {
    const now = nowSec();
    await insertRecording('rm1', { status: 'ready', uploadedParts: 1, expectedParts: 1, startedAt: now - 60, endedAt: now });
    const moments = Array.from({ length: 350 }, (_, i) => ({ id: `moment-${String(i).padStart(4, '0')}`, offsetMs: i * 1000 }));
    await post('/workspaces/ws_a/recordings/rm1/finalize', { expectedParts: 1, interrupted: true, moments: moments.slice(0, 200) });
    await post('/workspaces/ws_a/recordings/rm1/finalize', { expectedParts: 1, moments });
    const n = await db.prepare('SELECT COUNT(*) AS n FROM recording_moments WHERE recording_id = ?1').bind('rm1').first<{ n: number }>();
    expect(n?.n).toBe(350);
  });
});
