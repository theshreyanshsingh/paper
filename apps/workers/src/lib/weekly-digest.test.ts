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

/** A recording owned by `user`, in `ws1` unless another workspace is given. */
async function insertRec(
  id: string,
  user: string,
  startIso: string,
  opts: { status?: string; workspaceId?: string; summary?: string } = {}
): Promise<void> {
  const start = Date.parse(startIso) / 1000;
  await run(
    `INSERT INTO recordings (id, workspace_id, user_id, title, capture_mode, status, started_at, ended_at, created_at, updated_at, ai_summary_markdown)
     VALUES (?1, ?2, ?3, ?4, 'audio', ?5, ?6, ?7, ?6, ?6, ?8)`,
    id,
    opts.workspaceId ?? 'ws1',
    user,
    `Meeting ${id}`,
    opts.status ?? 'ready',
    start,
    start + 1800,
    opts.summary ?? '## General summary\n\nAI notes.'
  );
}

async function addWorkspace(id: string, members: string[]): Promise<void> {
  await run(`INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, 'org', ?1, ?1, 1, 1)`, id);
  for (const u of members) {
    await run(`INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'member', 2)`, `m_${id}_${u}`, id, u);
  }
}

async function addUser(id: string, timezone: string | null): Promise<void> {
  await run(`INSERT INTO users (id, email, name, created_at, updated_at) VALUES (?1, ?2, ?1, 1, 1)`, id, `${id}@example.com`);
  await run(`INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, 'ws1', ?2, 'member', 1)`, `m_${id}`, id);
  if (timezone) {
    await run(`INSERT INTO user_preferences (user_id, timezone, weekly_digest_enabled, updated_at) VALUES (?1, ?2, 1, 1)`, id, timezone);
  }
}

/** The ids of an `ok` claim's meetings (null for any other claim state). */
async function claimedIds(userId: string, weekKey: string, nowMs: number): Promise<string[] | null> {
  const c = await claimWeeklyDigest(env, { userId, weekKey }, nowMs);
  return c.state === 'ok' ? c.digest.meetings.map((m) => m.id) : null;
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

  it('keeps claiming new users while earlier claims wait for a re-drive (separate budgets)', async () => {
    // Six users due at 18:xx UTC; budgets of two claims and two re-drives per tick.
    for (let i = 1; i <= 5; i++) {
      await addUser(`u_b${i}`, null);
      await insertRec(`r_b${i}`, `u_b${i}`, '2026-12-17T09:00:00Z');
    }
    const limits = { claimsPerTick: 2, redrivesPerTick: 2 };
    const down = vi.fn(async () => ({ ok: false, configured: true, error: 'enqueue sidecar down' }));
    // The enqueue sidecar is down for the first two ticks: claims go on regardless.
    expect(await runWeeklyDigestTick(env, { nowMs: UTC_TICK, enqueue: down, ...limits })).toMatchObject({
      claimed: 2,
      redriven: 0,
      enqueueFailed: 2,
    });
    expect(await runWeeklyDigestTick(env, { nowMs: UTC_TICK + 10 * 60_000, enqueue: down, ...limits })).toMatchObject({
      claimed: 2,
      redriven: 2,
      enqueueFailed: 4,
    });
    const q = recorder();
    expect(await runWeeklyDigestTick(env, { nowMs: UTC_TICK + 20 * 60_000, enqueue: q.enqueue, ...limits })).toMatchObject({
      claimed: 2,
      redriven: 2,
      enqueued: 4,
    });
    expect(await runWeeklyDigestTick(env, { nowMs: UTC_TICK + 30 * 60_000, enqueue: q.enqueue, ...limits })).toMatchObject({
      claimed: 0,
      redriven: 2,
      enqueued: 2,
    });
    expect(await runWeeklyDigestTick(env, { nowMs: UTC_TICK + 40 * 60_000, enqueue: q.enqueue, ...limits })).toMatchObject({
      claimed: 0,
      redriven: 0,
      enqueued: 0,
    });
    // Every due user was claimed once and enqueued once, within the hour.
    const due = ['u_b1', 'u_b2', 'u_b3', 'u_b4', 'u_b5', 'u_utc'];
    expect(q.recipients().map((r) => r.userId).sort()).toEqual(due);
    const rows = await db
      .prepare('SELECT user_id, redrives, enqueued_at FROM weekly_digest_sends ORDER BY user_id')
      .all<{ user_id: string; redrives: number; enqueued_at: number | null }>();
    expect(rows.results.map((r) => r.user_id)).toEqual(due);
    expect(rows.results.every((r) => r.enqueued_at != null && r.redrives === 0)).toBe(true);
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

describe('workspace membership', () => {
  it('lists only meetings from workspaces the user is still a member of', async () => {
    await addWorkspace('ws_team', ['u_ny']);
    await addWorkspace('ws_left', []); // u_ny and u_none were removed from it
    await insertRec('r_team', 'u_ny', '2026-12-15T15:00:00Z', { workspaceId: 'ws_team' });
    await insertRec('r_left', 'u_ny', '2026-12-16T15:00:00Z', { workspaceId: 'ws_left' });
    await insertRec('r_none_left', 'u_none', '2026-12-16T15:00:00Z', { workspaceId: 'ws_left' });

    const q = recorder();
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: q.enqueue });
    // u_none's only meeting is in a workspace they left: no digest at all.
    expect(q.recipients()).toEqual([{ userId: 'u_ny', weekKey: WEEK }]);
    const c = await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, NY_TICK + 60_000);
    expect(c.state === 'ok' && c.digest.meetings.map((m) => [m.id, m.workspaceId])).toEqual([
      ['r_ny_edge_start', 'ws1'],
      ['r_ny_1', 'ws1'],
      ['r_team', 'ws_team'],
      ['r_ny_2', 'ws1'],
    ]);
    expect(c.state === 'ok' && c.digest.totals.meetings).toBe(4);
  });

  it('drops a workspace’s meetings when the user is removed before a retry', async () => {
    await addWorkspace('ws_team', ['u_ny']);
    await insertRec('r_team', 'u_ny', '2026-12-15T15:00:00Z', { workspaceId: 'ws_team' });
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: recorder().enqueue });
    const now = NY_TICK + 60_000;
    expect(await claimedIds('u_ny', WEEK, now)).toContain('r_team');
    await completeWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK, outcome: 'released' }, now);
    await run(`DELETE FROM workspace_members WHERE workspace_id = 'ws_team'`);
    expect(await claimedIds('u_ny', WEEK, now + 1000)).toEqual(['r_ny_edge_start', 'r_ny_1', 'r_ny_2']);
  });
});

describe('meetings not ready when the digest went out', () => {
  const NEXT_WEEK = '2026-12-26';
  const NEXT_NY_TICK = NY_TICK + 7 * 24 * 3600_000;

  async function sendWeek(userId: string, weekKey: string, tickMs: number): Promise<string[] | null> {
    await runWeeklyDigestTick(env, { nowMs: tickMs, enqueue: recorder().enqueue });
    const ids = await claimedIds(userId, weekKey, tickMs + 60_000);
    await completeWeeklyDigest(env, { userId, weekKey, outcome: 'sent', resendMessageId: `re_${weekKey}` }, tickMs + 120_000);
    return ids;
  }

  it('lists them the following week, and never lists a meeting twice', async () => {
    // Recorded before this week's 18:00 cut-off, still processing when the digest is claimed.
    await insertRec('r_late', 'u_ny', '2026-12-19T22:30:00Z', { status: 'processing' });
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: recorder().enqueue });
    const now = NY_TICK + 60_000;
    expect(await claimedIds('u_ny', WEEK, now)).toEqual(['r_ny_edge_start', 'r_ny_1', 'r_ny_2']);
    // Resend is down: the row is released. Meanwhile another meeting of this week becomes ready.
    await completeWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK, outcome: 'released', error: 'Resend 503' }, now);
    await insertRec('r_late_2', 'u_ny', '2026-12-19T20:00:00Z');
    // The retry lists exactly what the first attempt rendered (jobs re-sends that cached email).
    expect(await claimedIds('u_ny', WEEK, now + 1000)).toEqual(['r_ny_edge_start', 'r_ny_1', 'r_ny_2']);
    await completeWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK, outcome: 'sent', resendMessageId: 're_1' }, now + 2000);
    await run(`UPDATE recordings SET status = 'ready' WHERE id = 'r_late'`);

    await insertRec('r_next', 'u_ny', '2026-12-22T15:00:00Z');
    // Last week's two late meetings, then this week's (r_ny_edge_end starts exactly at 18:00 local).
    expect(await sendWeek('u_ny', NEXT_WEEK, NEXT_NY_TICK)).toEqual(['r_late_2', 'r_late', 'r_ny_edge_end', 'r_next']);
    // And the week after, none of them again.
    await insertRec('r_third', 'u_ny', '2026-12-29T15:00:00Z');
    expect(await sendWeek('u_ny', '2027-01-02', NEXT_NY_TICK + 7 * 24 * 3600_000)).toEqual(['r_third']);
  });

  it('sends a digest for a week whose only meeting was still processing at send time', async () => {
    // u_proc had a digest before; this week their only meeting is still processing at 18:00.
    await run(
      `INSERT INTO weekly_digest_sends (user_id, week_key, timezone, window_start, window_end, status, attempts, meeting_ids, created_at, updated_at)
       VALUES ('u_proc', '2026-12-12', 'America/New_York', ?1, ?2, 'sent', 1, '[]', 1, 1)`,
      Date.parse('2026-12-05T23:00:00Z') / 1000,
      NY_WEEK.start
    );
    const q = recorder();
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: q.enqueue });
    expect(q.recipients().map((r) => r.userId)).not.toContain('u_proc');
    await run(`UPDATE recordings SET status = 'ready' WHERE id = 'r_proc'`);
    expect(await sendWeek('u_proc', NEXT_WEEK, NEXT_NY_TICK)).toEqual(['r_proc']);
  });

  it('does not reach back on a user’s first digest', async () => {
    // r_ny_old is in the previous week's window and u_ny has never had a digest.
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: recorder().enqueue });
    expect(await claimedIds('u_ny', WEEK, NY_TICK + 60_000)).not.toContain('r_ny_old');
  });

  it('treats a digest sent before meeting ids were stored as covering its whole window', async () => {
    await run(
      `INSERT INTO weekly_digest_sends (user_id, week_key, timezone, window_start, window_end, status, attempts, created_at, updated_at)
       VALUES ('u_ny', '2026-12-12', 'America/New_York', ?1, ?2, 'sent', 1, 1, 1)`,
      Date.parse('2026-12-05T23:00:00Z') / 1000,
      NY_WEEK.start
    );
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: recorder().enqueue });
    expect(await claimedIds('u_ny', WEEK, NY_TICK + 60_000)).toEqual(['r_ny_edge_start', 'r_ny_1', 'r_ny_2']);
  });
});

describe('timezone moves', () => {
  it('starts where last week’s digest ended when the user moved west, so no meeting falls in between', async () => {
    // Last week's digest went out in UTC (window ended Sat 2026-12-12 18:00 UTC); u_none is in New
    // York now, whose window starts at 23:00 UTC. Their only meeting is in those five hours.
    const prevEnd = Date.parse('2026-12-12T18:00:00Z') / 1000;
    await run(
      `INSERT INTO weekly_digest_sends (user_id, week_key, timezone, window_start, window_end, status, attempts, meeting_ids, created_at, updated_at)
       VALUES ('u_none', '2026-12-12', 'UTC', ?1, ?2, 'sent', 1, '[]', 1, 1)`,
      prevEnd - 7 * 24 * 3600,
      prevEnd
    );
    await insertRec('r_gap', 'u_none', '2026-12-12T20:00:00Z');
    const q = recorder();
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: q.enqueue });
    expect(q.recipients()).toContainEqual({ userId: 'u_none', weekKey: WEEK });
    const c = await claimWeeklyDigest(env, { userId: 'u_none', weekKey: WEEK }, NY_TICK + 60_000);
    expect(c.state === 'ok' && [c.digest.windowStartSec, c.digest.meetings.map((m) => m.id)]).toEqual([prevEnd, ['r_gap']]);
  });

  it('keeps the regular window start when the last digest is older than last week', async () => {
    const oldEnd = Date.parse('2026-12-05T18:00:00Z') / 1000;
    await run(
      `INSERT INTO weekly_digest_sends (user_id, week_key, timezone, window_start, window_end, status, attempts, meeting_ids, created_at, updated_at)
       VALUES ('u_ny', '2026-12-05', 'UTC', ?1, ?2, 'sent', 1, '[]', 1, 1)`,
      oldEnd - 7 * 24 * 3600,
      oldEnd
    );
    await runWeeklyDigestTick(env, { nowMs: NY_TICK, enqueue: recorder().enqueue });
    const c = await claimWeeklyDigest(env, { userId: 'u_ny', weekKey: WEEK }, NY_TICK + 60_000);
    expect(c.state === 'ok' && c.digest.windowStartSec).toBe(NY_WEEK.start);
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
