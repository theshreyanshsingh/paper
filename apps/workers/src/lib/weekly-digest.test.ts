import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DomainEvent, WeeklyDigestBatchEvent } from '@paper/shared';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { internalRoutes } from '../routes/internal';
import { claimWeeklyDigest, completeWeeklyDigest, runWeeklyDigestTick, unsubscribeWeeklyDigest } from './weekly-digest';
import { signWeeklyDigestUnsubscribeToken, verifyWeeklyDigestUnsubscribeToken } from './weekly-digest-token';
import type { PaperBindings } from '../types';

/**
 * Weekly digest against a real D1 with every migration applied.
 * Saturday 2026-12-19: 18:10 in New York (EST) is 23:10 UTC; 18:20 UTC is 13:20 in New York.
 */
const SECRET = 'test-internal-secret';
const NY_TICK = Date.parse('2026-12-19T23:10:00Z');
const UTC_TICK = Date.parse('2026-12-19T18:20:00Z');
const NY_WEEK = { start: Date.parse('2026-12-12T23:00:00Z') / 1000, end: Date.parse('2026-12-19T23:00:00Z') / 1000 };
const WEEK = '2026-12-19';

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
  env = { DB: db, PAPER_INTERNAL_SECRET: SECRET, PAPER_APP_URL: 'https://app.test/' } as unknown as PaperBindings;
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function run(sql: string, ...binds: unknown[]): Promise<void> {
  await db.prepare(sql).bind(...binds).run();
}

async function sendRow(userId: string, weekKey = WEEK) {
  return db
    .prepare('SELECT * FROM weekly_digest_sends WHERE user_id = ?1 AND week_key = ?2')
    .bind(userId, weekKey)
    .first<{
      status: string;
      timezone: string;
      window_start: number;
      window_end: number;
      enqueued_at: number | null;
      redrives: number;
      attempts: number;
      lease_until: number | null;
      resend_message_id: string | null;
    }>();
}

function recorder() {
  const events: DomainEvent[] = [];
  const enqueue = vi.fn(async (_env: PaperBindings, ev: DomainEvent) => {
    events.push(ev);
    return { ok: true, configured: true };
  });
  const recipients = () =>
    events.flatMap((e) => (e.type === 'weekly.digest.batch' ? (e as WeeklyDigestBatchEvent).recipients : []));
  return { events, enqueue, recipients };
}

beforeEach(async () => {
  for (const t of [
    'weekly_digest_sends',
    'recording_transcript_segments',
    'recordings',
    'user_preferences',
    'workspace_members',
    'workspaces',
    'organizations',
    'users',
  ]) {
    await run(`DELETE FROM ${t}`);
  }
  await run(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('org', 'Org', 'org', 1, 1)`);
  await run(
    `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES ('ws1', 'org', 'WS', 'ws', 1, 1)`
  );
  const users: Array<[string, string | null, number]> = [
    ['u_ny', 'America/New_York', 1], // due at NY_TICK, two meetings this week
    ['u_utc', null, 1], // no timezone stored → UTC
    ['u_opt', 'America/New_York', 0], // opted out
    ['u_none', 'America/New_York', 1], // no meetings this week
    ['u_tokyo', 'Asia/Tokyo', 1], // not 18:00 in Tokyo at NY_TICK
    ['u_proc', 'America/New_York', 1], // only a recording still processing
  ];
  for (const [id, tz, enabled] of users) {
    await run(`INSERT INTO users (id, email, name, created_at, updated_at) VALUES (?1, ?2, ?3, 1, 1)`, id, `${id}@example.com`, id);
    await run(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, 'ws1', ?2, 'member', 1)`,
      `m_${id}`,
      id
    );
    if (id !== 'u_utc') {
      await run(
        `INSERT INTO user_preferences (user_id, timezone, weekly_digest_enabled, updated_at) VALUES (?1, ?2, ?3, 1)`,
        id,
        tz,
        enabled
      );
    }
  }
  const rec = async (id: string, user: string, startIso: string, status = 'ready', extra: Record<string, unknown> = {}) => {
    const start = Date.parse(startIso) / 1000;
    await run(
      `INSERT INTO recordings (id, workspace_id, user_id, title, capture_mode, status, started_at, ended_at, created_at, updated_at, summary_markdown, ai_summary_markdown)
       VALUES (?1, 'ws1', ?2, ?3, 'audio', ?4, ?5, ?6, ?5, ?5, ?7, ?8)`,
      id,
      user,
      (extra.title as string | null | undefined) ?? `Meeting ${id}`,
      status,
      start,
      start + ((extra.durationSec as number | undefined) ?? 1800),
      (extra.summary as string | null | undefined) ?? null,
      (extra.ai as string | null | undefined) ?? '## General summary\n\nAI notes.'
    );
  };
  await rec('r_ny_1', 'u_ny', '2026-12-14T15:00:00Z', 'ready', { summary: '## General summary\n\nEdited notes.' });
  await rec('r_ny_2', 'u_ny', '2026-12-18T15:00:00Z', 'ready', { durationSec: 2700 });
  await rec('r_ny_edge_start', 'u_ny', '2026-12-12T23:00:00Z', 'ready'); // exactly at window start: included
  await rec('r_ny_edge_end', 'u_ny', '2026-12-19T23:00:00Z', 'ready'); // exactly at window end: next week
  await rec('r_ny_old', 'u_ny', '2026-12-10T15:00:00Z', 'ready');
  await rec('r_utc', 'u_utc', '2026-12-17T09:00:00Z', 'ready');
  await rec('r_opt', 'u_opt', '2026-12-17T09:00:00Z', 'ready');
  await rec('r_tokyo', 'u_tokyo', '2026-12-17T09:00:00Z', 'ready');
  await rec('r_proc', 'u_proc', '2026-12-17T09:00:00Z', 'processing');
});

describe('runWeeklyDigestTick', () => {
  it('claims only users whose local time is Saturday 18:xx, with a ready meeting this week, opted in', async () => {
    const q = recorder();
    const res = await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: q.enqueue });
    expect(res).toMatchObject({ claimed: 1, enqueued: 1, enqueueFailed: 0 });
    expect(q.events).toHaveLength(1);
    expect(q.recipients()).toEqual([{ userId: 'u_ny', weekKey: WEEK }]);
    const row = await sendRow('u_ny');
    expect(row).toMatchObject({
      status: 'queued',
      timezone: 'America/New_York',
      window_start: NY_WEEK.start,
      window_end: NY_WEEK.end,
      enqueued_at: NY_TICK / 1000,
    });
    for (const u of ['u_utc', 'u_opt', 'u_none', 'u_tokyo', 'u_proc']) {
      expect(await sendRow(u)).toBeNull();
    }
  });

  it('never claims or enqueues the same (user, week) twice across ticks in the hour', async () => {
    const q = recorder();
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: q.enqueue });
    for (const t of [NY_TICK + 10 * 60_000, NY_TICK + 20 * 60_000, NY_TICK + 30 * 60_000, NY_TICK + 40 * 60_000]) {
      const res = await runWeeklyDigestTick(env, { nowMs: t, enqueue: q.enqueue });
      expect(res).toMatchObject({ claimed: 0, redriven: 0, enqueued: 0 });
    }
    expect(q.recipients()).toEqual([{ userId: 'u_ny', weekKey: WEEK }]);
    const rows = await db.prepare('SELECT COUNT(*) AS n FROM weekly_digest_sends').first<{ n: number }>();
    expect(rows?.n).toBe(1);
  });

  it('does nothing outside the Saturday 18:00 hour', async () => {
    const q = recorder();
    for (const t of [NY_TICK - 70 * 60_000, NY_TICK + 60 * 60_000, Date.parse('2026-12-16T23:10:00Z')]) {
      await runWeeklyDigestTick(env, { nowMs: t, enqueue: q.enqueue });
    }
    expect(q.enqueue).not.toHaveBeenCalled();
  });

  it('schedules users without a stored timezone as UTC', async () => {
    const q = recorder();
    await runWeeklyDigestTick(env, { nowMs: UTC_TICK, enqueue: q.enqueue });
    expect(q.recipients()).toEqual([{ userId: 'u_utc', weekKey: WEEK }]);
    expect(await sendRow('u_utc')).toMatchObject({
      timezone: 'UTC',
      window_start: Date.parse('2026-12-12T18:00:00Z') / 1000,
      window_end: Date.parse('2026-12-19T18:00:00Z') / 1000,
    });
  });

  it('retries a failed enqueue on the next tick without using up a re-drive', async () => {
    const failing = vi.fn(async () => ({ ok: false, configured: true, error: 'down' }));
    const first = await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: failing });
    expect(first).toMatchObject({ claimed: 1, enqueued: 0, enqueueFailed: 1 });
    expect((await sendRow('u_ny'))?.enqueued_at).toBeNull();

    const q = recorder();
    const second = await runWeeklyDigestTick(env, { nowMs: NY_TICK + 10 * 60_000, enqueue: q.enqueue });
    expect(second).toMatchObject({ claimed: 0, redriven: 1, enqueued: 1 });
    expect(q.recipients()).toEqual([{ userId: 'u_ny', weekKey: WEEK }]);
    expect(await sendRow('u_ny')).toMatchObject({ redrives: 0, enqueued_at: NY_TICK / 1000 + 600 });
  });

  it('re-drives a row whose job was lost, at most three times, then gives up after a day', async () => {
    const q = recorder();
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: q.enqueue });
    let t = NY_TICK;
    for (let i = 0; i < 5; i++) {
      t += 61 * 60_000;
      await runWeeklyDigestTick(env, { nowMs: t, enqueue: q.enqueue });
    }
    expect(q.recipients()).toHaveLength(4); // first enqueue + 3 re-drives
    expect((await sendRow('u_ny'))?.redrives).toBe(3);
    await runWeeklyDigestTick(env, { nowMs: NY_TICK + 25 * 3600_000, enqueue: q.enqueue });
    expect((await sendRow('u_ny'))?.status).toBe('failed');
  });
});

describe('claimWeeklyDigest / completeWeeklyDigest', () => {
  async function queued(): Promise<void> {
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: recorder().enqueue });
  }

  it('returns the week’s ready meetings (oldest first), totals and signed links', async () => {
    await queued();
    const c = await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, NY_TICK + 60_000);
    expect(c.state).toBe('ok');
    if (c.state !== 'ok') return;
    const d = c.digest;
    expect(d.meetings.map((m) => m.id)).toEqual(['r_ny_edge_start', 'r_ny_1', 'r_ny_2']);
    expect(d.totals).toEqual({ meetings: 3, durationSec: 1800 + 1800 + 2700 });
    expect(d.meetings[1]).toMatchObject({
      url: 'https://app.test/w/ws1/recordings/r_ny_1',
      summaryMarkdown: '## General summary\n\nEdited notes.', // user edit wins over the AI summary
      durationSec: 1800,
    });
    expect(d.meetings[2]?.summaryMarkdown).toBe('## General summary\n\nAI notes.');
    expect(d.user.email).toBe('u_ny@example.com');
    expect(d.settingsUrl).toBe('https://app.test/w/ws1/settings?section=notifications');
    const link = new URL(d.oneClickUnsubscribeUrl);
    expect(link.pathname).toBe('/api/email/unsubscribe/weekly-digest');
    expect(await verifyWeeklyDigestUnsubscribeToken(SECRET, 'u_ny', link.searchParams.get('t')!)).toBe(true);
    expect(new URL(d.unsubscribeUrl).pathname).toBe('/unsubscribe/weekly-digest');
    expect(await sendRow('u_ny')).toMatchObject({ status: 'sending', attempts: 1 });
  });

  it('lets only one job hold the lease, and never sends a week twice', async () => {
    await queued();
    const now = NY_TICK + 60_000;
    expect((await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, now)).state).toBe('ok');
    const second = await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, now + 1000);
    expect(second.state).toBe('busy');

    await completeWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK, outcome: 'sent', resendMessageId: 're_1' }, now + 2000);
    expect(await sendRow('u_ny')).toMatchObject({ status: 'sent', resend_message_id: 're_1', lease_until: null });
    // A duplicate event, a job retry, or a claim long after the lease would have expired: all done.
    for (const t of [now + 3000, now + 3600_000]) {
      expect(await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, t)).toEqual({ state: 'done', status: 'sent' });
    }
    // And the cron does not pick the user again for that week.
    const q = recorder();
    await runWeeklyDigestTick(env, { nowMs: NY_TICK + 30 * 60_000, enqueue: q.enqueue });
    expect(q.enqueue).not.toHaveBeenCalled();
  });

  it('lets a retry re-claim after a release or an expired lease', async () => {
    await queued();
    const now = NY_TICK + 60_000;
    await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, now);
    await completeWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK, outcome: 'released', error: 'Resend 503' }, now);
    expect((await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, now + 1000)).state).toBe('ok');
    // Crashed holder: the lease (15 min) runs out and the next claim takes over.
    expect((await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, now + 16 * 60_000)).state).toBe('ok');
    expect((await sendRow('u_ny'))?.attempts).toBe(3);
  });

  it('skips the send when the user opted out after it was queued', async () => {
    await queued();
    await run('UPDATE user_preferences SET weekly_digest_enabled = 0 WHERE user_id = ?1', 'u_ny');
    expect(await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, NY_TICK + 60_000)).toEqual({
      state: 'skipped',
      reason: 'opted_out',
    });
    expect((await sendRow('u_ny'))?.status).toBe('skipped');
  });

  it('does not list a meeting twice when the user changed timezone between digests', async () => {
    // Last week's digest (sent in UTC) ended at Sat 2026-12-12 18:00 UTC; NY's window starts 23:00 UTC,
    // so no overlap here — simulate one that ended later than this week's window start instead.
    await run(
      `INSERT INTO weekly_digest_sends (user_id, week_key, timezone, window_start, window_end, status, created_at, updated_at)
       VALUES ('u_ny', '2026-12-12', 'Asia/Tokyo', 0, ?1, 'sent', 1, 1)`,
      Date.parse('2026-12-13T00:00:00Z') / 1000
    );
    await queued();
    const c = await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, NY_TICK + 60_000);
    expect(c.state === 'ok' && c.digest.meetings.map((m) => m.id)).toEqual(['r_ny_1', 'r_ny_2']);
  });
});

describe('unsubscribe', () => {
  it('turns the digest off with a valid token and rejects anything else', async () => {
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: recorder().enqueue });
    const token = await signWeeklyDigestUnsubscribeToken(SECRET, 'u_ny');
    expect(await unsubscribeWeeklyDigest(env, { userId: 'u_ny', token: token.slice(0, -2) + 'AA' })).toEqual({
      ok: false,
      error: 'invalid_token',
    });
    expect(await unsubscribeWeeklyDigest(env, { userId: 'u_utc', token })).toEqual({ ok: false, error: 'invalid_token' });
    expect(await unsubscribeWeeklyDigest(env, { userId: 'u_ny', token })).toEqual({ ok: true });
    const pref = await db
      .prepare('SELECT weekly_digest_enabled FROM user_preferences WHERE user_id = ?1')
      .bind('u_ny')
      .first<{ weekly_digest_enabled: number }>();
    expect(pref?.weekly_digest_enabled).toBe(0);
    expect((await sendRow('u_ny'))?.status).toBe('skipped');
    // Users with no preferences row yet get one.
    const t2 = await signWeeklyDigestUnsubscribeToken(SECRET, 'u_utc');
    const res = await internalRoutes.request(
      '/weekly-digest/unsubscribe',
      {
        method: 'POST',
        headers: { 'X-Paper-Internal': SECRET, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'u_utc', token: t2 }),
      },
      env
    );
    expect(res.status).toBe(200);
    expect(
      (
        await db
          .prepare('SELECT weekly_digest_enabled FROM user_preferences WHERE user_id = ?1')
          .bind('u_utc')
          .first<{ weekly_digest_enabled: number }>()
      )?.weekly_digest_enabled
    ).toBe(0);
  });
});

describe('preferences: timezone + weekly digest toggle', () => {
  function call(path: string, body: unknown): Promise<Response> {
    return Promise.resolve(
      internalRoutes.request(
        path,
        {
          method: 'POST',
          headers: { 'X-Paper-Internal': SECRET, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        env
      )
    );
  }

  beforeEach(async () => {
    await run(`DELETE FROM web_user_map`);
    await run(`INSERT INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES ('web_utc', 'u_utc', 1)`);
  });

  it('validates the timezone with Intl, stores it, and defaults the digest to on', async () => {
    expect((await call('/user/preferences-set', { webUserId: 'web_utc', timezone: 'Mars/Base' })).status).toBe(400);
    expect((await call('/user/preferences-set', { webUserId: 'web_utc', timezone: 'Europe/Paris' })).status).toBe(200);
    const prefs = (await (await call('/user/preferences-get', { webUserId: 'web_utc' })).json()) as Record<string, unknown>;
    expect(prefs).toMatchObject({ timezone: 'Europe/Paris', weeklyDigestEnabled: true, participantEmailsEnabled: true });

    expect((await call('/user/preferences-set', { webUserId: 'web_utc', weeklyDigestEnabled: false })).status).toBe(200);
    const after = (await (await call('/user/preferences-get', { webUserId: 'web_utc' })).json()) as Record<string, unknown>;
    expect(after).toMatchObject({ timezone: 'Europe/Paris', weeklyDigestEnabled: false });
  });
});

describe('candidate query plan', () => {
  it('uses the (status, recorded-at) index', async () => {
    const plan = await db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT r.user_id FROM recordings r
         WHERE r.status = 'ready' AND COALESCE(r.started_at, r.created_at) >= ?1 AND COALESCE(r.started_at, r.created_at) < ?2`
      )
      .bind(0, 1)
      .all<{ detail: string }>();
    expect((plan.results ?? []).map((r) => r.detail).join(' ')).toContain('idx_recordings_status_recorded_at');
  });
});
