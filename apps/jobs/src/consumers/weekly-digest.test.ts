import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Redis from 'ioredis';
import { parseDomainEvent, type WeeklyDigestPayload } from '@paper/shared';
import { isDeferError, isPermanentError } from '../lib/http';
import { digestWorkspaceId, processWeeklyDigest, processWeeklyDigestBatch } from './weekly-digest';
import type { OpenRouterCredential } from '../lib/openrouter-key';
import type { WeekInReview } from '../lib/openrouter-weekly-digest';

const platformCredential = async (workspaceId: string): Promise<OpenRouterCredential> => ({
  apiKey: 'sk-platform',
  source: 'platform',
  workspaceId,
});

const SUMMARY = `## General summary

Planning sync for the March beta. The team agreed on scope.

## Action items

| Owner | Task |
| --- | --- |
| Priya | Draft the rollout checklist |

## Key decisions

- Beta ships March 3.
`;

const digest: WeeklyDigestPayload = {
  userId: 'u1',
  weekKey: '2026-12-19',
  timeZone: 'America/New_York',
  windowStartSec: Date.parse('2026-12-12T23:00:00Z') / 1000,
  windowEndSec: Date.parse('2026-12-19T23:00:00Z') / 1000,
  user: { email: 'ana@example.com', name: 'Ana' },
  totals: { meetings: 2, durationSec: 4500 },
  meetings: [
    {
      id: 'r1',
      workspaceId: 'ws1',
      title: 'Beta planning <script>',
      recordedAt: Date.parse('2026-12-14T15:00:00Z') / 1000,
      durationSec: 2700,
      url: 'https://app.test/w/ws1/recordings/r1',
      summaryMarkdown: SUMMARY,
    },
    {
      id: 'r2',
      workspaceId: 'ws1',
      title: 'Quick call',
      recordedAt: Date.parse('2026-12-16T15:00:00Z') / 1000,
      durationSec: 1800,
      url: 'https://app.test/w/ws1/recordings/r2',
      summaryMarkdown: null,
    },
  ],
  appUrl: 'https://app.test',
  settingsUrl: 'https://app.test/w/ws1/settings?section=notifications',
  unsubscribeUrl: 'https://app.test/unsubscribe/weekly-digest?u=u1&t=tok',
  oneClickUnsubscribeUrl: 'https://app.test/api/email/unsubscribe/weekly-digest?u=u1&t=tok',
};

const ev = {
  type: 'weekly.digest.requested' as const,
  userId: 'u1',
  weekKey: '2026-12-19',
  idempotencyKey: 'weekly-digest-u1-2026-12-19',
};

type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> };

function fakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
  };
}

/** Routes fetch by URL: Worker claim/complete and Resend. */
function stubFetch(opts: { claim?: unknown; resend?: () => Response }) {
  const calls: Call[] = [];
  const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ url, body, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.endsWith('/v1/internal/weekly-digest/claim')) {
      return Response.json(opts.claim ?? { state: 'ok', leaseUntil: 1, digest });
    }
    if (url.endsWith('/v1/internal/weekly-digest/complete')) return Response.json({ ok: true, updated: true });
    if (url === 'https://api.resend.com/emails') return opts.resend ? opts.resend() : Response.json({ id: 're_123' });
    return new Response('unexpected', { status: 500 });
  });
  vi.stubGlobal('fetch', f);
  const of = (suffix: string) => calls.filter((c) => c.url.endsWith(suffix));
  return { calls, resend: () => of('/emails'), completes: () => of('/weekly-digest/complete').map((c) => c.body) };
}

const saved = { ...process.env };
beforeEach(() => {
  process.env.PAPER_API_BASE = 'https://api.test';
  process.env.PAPER_INTERNAL_SECRET = 's';
  process.env.RESEND_API_KEY = 're_test';
  process.env.EMAIL_FROM = 'Paper <digest@example.com>';
});
afterEach(() => {
  process.env = { ...saved };
  vi.unstubAllGlobals();
});

describe('digestWorkspaceId', () => {
  it('picks the workspace holding most of the meetings, first seen on a tie', () => {
    expect(digestWorkspaceId([])).toBeNull();
    expect(digestWorkspaceId([{ workspaceId: 'a' }, { workspaceId: 'b' }])).toBe('a');
    expect(digestWorkspaceId([{ workspaceId: 'a' }, { workspaceId: 'b' }, { workspaceId: 'b' }])).toBe('b');
  });
});

describe('processWeeklyDigest', () => {
  it('runs the week in review on the workspace key it resolves', async () => {
    stubFetch({});
    const redis = fakeRedis();
    const resolveCredential = vi.fn(
      async (workspaceId: string): Promise<OpenRouterCredential> => ({ apiKey: 'sk-own', source: 'workspace', workspaceId })
    );
    const generateReview = vi.fn(async (_input: string, credential: OpenRouterCredential) => {
      expect(credential).toEqual({ apiKey: 'sk-own', source: 'workspace', workspaceId: digest.meetings[0]!.workspaceId });
      return { themes: ['x'], unresolved: [], nextSteps: [] };
    });
    await processWeeklyDigest(ev, { redis: redis as unknown as Redis, generateReview, resolveCredential });
    expect(resolveCredential).toHaveBeenCalledWith(digest.meetings[0]!.workspaceId);
    expect(generateReview).toHaveBeenCalledTimes(1);
  });

  it('sends only the billed workspace’s meetings to the model, and still lists every meeting', async () => {
    const meeting = (id: string, workspaceId: string, title: string, summary: string | null) => ({
      ...digest.meetings[0]!,
      id,
      workspaceId,
      title,
      url: `https://app.test/w/${workspaceId}/recordings/${id}`,
      summaryMarkdown: summary,
    });
    const mixed: WeeklyDigestPayload = {
      ...digest,
      totals: { meetings: 5, durationSec: 5 * 2700 },
      meetings: [
        meeting('p1', 'ws_personal', 'Personal retro', SUMMARY),
        meeting('t1', 'ws_team', 'Team sync', SUMMARY),
        meeting('p2', 'ws_personal', 'Personal notes', null),
        meeting('p3', 'ws_personal', 'Personal draft', null),
        meeting('t2', 'ws_team', 'Team planning', SUMMARY),
      ],
    };
    const http = stubFetch({ claim: { state: 'ok', leaseUntil: 1, digest: mixed } });
    const resolveCredential = vi.fn(
      async (workspaceId: string): Promise<OpenRouterCredential> => ({ apiKey: `sk-${workspaceId}`, source: 'workspace', workspaceId })
    );
    const generateReview = vi.fn<(input: string, credential: OpenRouterCredential) => Promise<WeekInReview>>(async () => ({
      themes: ['Team planning'],
      unresolved: [],
      nextSteps: [],
    }));
    await processWeeklyDigest(ev, { redis: fakeRedis() as unknown as Redis, generateReview, resolveCredential });

    // ws_team holds most of the summarized meetings (ws_personal has more meetings, but one summary).
    expect(resolveCredential).toHaveBeenCalledTimes(1);
    expect(resolveCredential).toHaveBeenCalledWith('ws_team');
    expect(generateReview).toHaveBeenCalledTimes(1);
    const [input, credential] = generateReview.mock.calls[0]!;
    expect(credential.workspaceId).toBe('ws_team');
    expect(input).toContain('Team sync');
    expect(input).toContain('Team planning');
    expect(input).not.toContain('Personal');
    const html = String(http.resend()[0]!.body.html);
    for (const title of ['Personal retro', 'Team sync', 'Personal notes', 'Personal draft', 'Team planning']) {
      expect(html).toContain(title);
    }
  });

  it('skips the model when no meeting has a stored summary', async () => {
    const bare: WeeklyDigestPayload = { ...digest, meetings: digest.meetings.map((m) => ({ ...m, summaryMarkdown: null })) };
    stubFetch({ claim: { state: 'ok', leaseUntil: 1, digest: bare } });
    const resolveCredential = vi.fn(platformCredential);
    const generateReview = vi.fn(async () => undefined);
    await processWeeklyDigest(ev, { redis: fakeRedis() as unknown as Redis, generateReview, resolveCredential });
    expect(resolveCredential).not.toHaveBeenCalled();
    expect(generateReview).not.toHaveBeenCalled();
  });

  it('sends the factual digest with unsubscribe headers when the AI call fails', async () => {
    const http = stubFetch({});
    const redis = fakeRedis();
    const generateReview = vi.fn(async () => {
      throw new Error('OpenRouter 503');
    });
    await processWeeklyDigest(ev, { redis: redis as unknown as Redis, generateReview, resolveCredential: platformCredential });

    expect(generateReview).toHaveBeenCalledTimes(1);
    const [mail] = http.resend();
    expect(mail!.headers['Idempotency-Key']).toBe('weekly-digest-u1-2026-12-19');
    const body = mail!.body as { to: string[]; subject: string; html: string; text: string; headers: Record<string, string> };
    expect(body.to).toEqual(['ana@example.com']);
    expect(body.subject).toBe('Your week in Paper: 2 meetings, 1 hr 15 min');
    expect(body.headers).toEqual({
      'List-Unsubscribe': '<https://app.test/api/email/unsubscribe/weekly-digest?u=u1&t=tok>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(body.html).toContain('Beta planning &lt;script&gt;');
    expect(body.html).not.toContain('<script>');
    expect(body.html).toContain('Planning sync for the March beta.');
    expect(body.html).toContain('Draft the rollout checklist');
    expect(body.html).toContain('Beta ships March 3.');
    expect(body.html).not.toContain('Week in review');
    expect(body.html).not.toMatch(/<img/i); // no tracking pixel (no images at all)
    expect(body.text).toContain('Mon, Dec 14, 10:00 AM · 45 min'); // user's timezone (EST)
    expect(body.text).toContain('Unsubscribe from the weekly digest: https://app.test/unsubscribe/weekly-digest?u=u1&t=tok');
    expect(http.completes()).toEqual([{ userId: 'u1', weekKey: '2026-12-19', outcome: 'sent', resendMessageId: 're_123' }]);
  });

  it('adds the week in review when the model answers, from one call per user per week', async () => {
    const http = stubFetch({ resend: () => new Response('down', { status: 503 }) });
    const redis = fakeRedis();
    const generateReview = vi.fn(async (input: string) => {
      expect(input).toContain('Beta planning');
      expect(input).toContain('Action items: Priya: Draft the rollout checklist');
      return { themes: ['The March beta'], unresolved: ['Rollout checklist owner Priya'], nextSteps: ['Review the checklist', 'Confirm March 3'] };
    });
    // Resend is down: the row is released and the job retries later.
    const err = await processWeeklyDigest(ev, { redis: redis as unknown as Redis, generateReview, resolveCredential: platformCredential }).catch((e: unknown) => e);
    expect(isPermanentError(err)).toBe(false);
    expect(http.completes()).toMatchObject([{ outcome: 'released' }]);

    // Retry: same rendered message (so Resend's idempotency key applies), no second LLM call.
    const http2 = stubFetch({});
    await processWeeklyDigest(ev, { redis: redis as unknown as Redis, generateReview, resolveCredential: platformCredential });
    expect(generateReview).toHaveBeenCalledTimes(1);
    const first = http.resend()[0]!.body;
    const second = http2.resend()[0]!.body;
    expect(second).toEqual(first);
    expect(String(second.html)).toContain('Week in review');
    expect(String(second.html)).toContain('1. Review the checklist');
    expect(http2.completes()).toMatchObject([{ outcome: 'sent', resendMessageId: 're_123' }]);
  });

  it('does not send when another job holds the lease (deferred) or the week is already done', async () => {
    const busy = stubFetch({ claim: { state: 'busy', retryAfterSec: 120 } });
    const err = await processWeeklyDigest(ev, { redis: fakeRedis() as unknown as Redis }).catch((e: unknown) => e);
    expect(isDeferError(err)).toBe(true);
    expect(busy.resend()).toHaveLength(0);

    const done = stubFetch({ claim: { state: 'done', status: 'sent' } });
    await processWeeklyDigest(ev, { redis: fakeRedis() as unknown as Redis });
    expect(done.resend()).toHaveLength(0);
    expect(done.completes()).toHaveLength(0);
  });

  it('marks a rejected message failed (no retry) and treats an idempotency conflict as sent', async () => {
    const rejected = stubFetch({ resend: () => new Response('{"name":"validation_error"}', { status: 422 }) });
    const err = await processWeeklyDigest(ev, { redis: fakeRedis() as unknown as Redis, generateReview: async () => undefined }).catch(
      (e: unknown) => e
    );
    expect(isPermanentError(err)).toBe(true);
    expect(rejected.completes()).toMatchObject([{ outcome: 'failed' }]);

    const conflict = stubFetch({ resend: () => new Response('{"name":"invalid_idempotent_request"}', { status: 409 }) });
    await processWeeklyDigest(ev, { redis: fakeRedis() as unknown as Redis, generateReview: async () => undefined });
    expect(conflict.completes()).toMatchObject([{ outcome: 'sent' }]);
  });
});

describe('processWeeklyDigestBatch', () => {
  it('fans out one valid weekly.digest.requested event per recipient in a single LPUSH', async () => {
    const lpush = vi.fn(async () => 2);
    await processWeeklyDigestBatch(
      {
        type: 'weekly.digest.batch',
        idempotencyKey: 'b1',
        recipients: [
          { userId: 'u1', weekKey: '2026-12-19' },
          { userId: 'u2', weekKey: '2026-12-19' },
        ],
      },
      { redis: { lpush } as unknown as Redis }
    );
    expect(lpush).toHaveBeenCalledTimes(1);
    const [queue, ...events] = lpush.mock.calls[0] as unknown as [string, ...string[]];
    expect(queue).toBe('paper:queue:email');
    expect(events.map((e) => parseDomainEvent(JSON.parse(e)).success)).toEqual([true, true]);
    expect(JSON.parse(events[1]!)).toMatchObject({ userId: 'u2', idempotencyKey: 'weekly-digest-u2-2026-12-19' });
  });
});
