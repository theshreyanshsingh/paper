import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENROUTER_KEY_REJECTED_CODE } from '@paper/shared';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { internalRoutes } from './internal';
import type { PaperBindings } from '../types';

/**
 * The jobs merge posts `complete-stt` twice: phase 1 with the transcript (row becomes `ready`),
 * phase 2 with the title and AI summary. Real D1 with every migration; jobs and Resend are stubs.
 */
const SECRET = 'test-internal-secret';
const T0 = 1_765_000_000;

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

const realFetch = globalThis.fetch;
const calls: Array<{ url: string; body: string | null }> = [];

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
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

beforeEach(async () => {
  env = {
    DB: db,
    PAPER_INTERNAL_SECRET: SECRET,
    PAPER_ENQUEUE_BASE_URL: 'https://jobs.test',
    OPENROUTER_API_KEY: 'sk-or-v1-platform-key-000000000000000000000000',
    RESEND_API_KEY: 're_test',
    PAPER_APP_URL: 'https://paper.example',
  } as unknown as PaperBindings;
  calls.length = 0;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://jobs.test/')) {
      calls.push({ url, body: typeof init?.body === 'string' ? init.body : null });
      return new Response(null, { status: 202 });
    }
    if (url.startsWith('https://api.resend.com/')) {
      calls.push({ url, body: typeof init?.body === 'string' ? init.body : null });
      return Response.json({ id: 'email_1' });
    }
    return realFetch(input, init);
  });

  for (const t of [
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
  await run(`INSERT INTO users (id, email, created_at, updated_at) VALUES ('u_owner', 'owner@example.com', ?1, ?1)`, T0);
  await run(`INSERT INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES ('web_owner', 'u_owner', ?1)`, T0);
  await run(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('org_a', 'org_a', 'org_a', ?1, ?1)`, T0);
  await run(
    `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES ('ws_a', 'org_a', 'ws_a', 'ws_a', ?1, ?1)`,
    T0
  );
  await run(
    `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES ('ws_a:u_owner', 'ws_a', 'u_owner', 'owner', ?1)`,
    T0
  );
  await run(
    `INSERT INTO recordings (id, workspace_id, user_id, capture_mode, status, r2_prefix, expected_parts, uploaded_parts, started_at, ended_at, created_at, updated_at)
     VALUES ('rec_1', 'ws_a', 'u_owner', 'audio', 'processing', 'ws_a/rec_1', 2, 2, ?1, ?2, ?1, ?2)`,
    T0,
    T0 + 600
  );
  await run(
    `INSERT INTO recording_participant_invites (id, recording_id, email, created_at)
     VALUES ('inv_1', 'rec_1', 'guest@example.com', ?1)`,
    T0
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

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

async function recordingRow() {
  return db
    .prepare(
      `SELECT status, title, transcript_markdown, ai_summary_markdown, merge_error, summary_email_sent_at
       FROM recordings WHERE id = 'rec_1'`
    )
    .first<{
      status: string;
      title: string | null;
      transcript_markdown: string | null;
      ai_summary_markdown: string | null;
      merge_error: string | null;
      summary_email_sent_at: number | null;
    }>();
}

async function inviteNotifiedAt() {
  return (
    await db.prepare(`SELECT notify_sent_at FROM recording_participant_invites WHERE id = 'inv_1'`).first<{
      notify_sent_at: number | null;
    }>()
  )?.notify_sent_at;
}

const phase1 = { recordingId: 'rec_1', at: T0 + 700, transcriptMarkdown: '**[0:00]** Old transcript' };
const phase2 = {
  recordingId: 'rec_1',
  at: T0 + 730,
  suggestedTitle: 'Old run title',
  aiSummaryMarkdown: '## Summary\nFrom the old run.',
};

describe('POST /recording/complete-stt', () => {
  it('ignores phase 2 of an older merge after a Regenerate, and sends no emails for it', async () => {
    expect(await (await call('/recording/complete-stt', phase1)).json()).toEqual({ ok: true });
    expect(await recordingRow()).toMatchObject({ status: 'ready', transcript_markdown: phase1.transcriptMarkdown });

    const requeue = await call('/recording/requeue-stt', { webUserId: 'web_owner', workspaceId: 'ws_a', recordingId: 'rec_1' });
    expect(requeue.status).toBe(200);
    expect(calls.map((c) => c.url)).toEqual(['https://jobs.test/enqueue']);

    const late = await call('/recording/complete-stt', phase2);
    expect(late.status).toBe(200);
    expect(await late.json()).toEqual({ ok: true, superseded: true });
    expect(await recordingRow()).toEqual({
      status: 'processing',
      title: null,
      transcript_markdown: null,
      ai_summary_markdown: null,
      merge_error: null,
      summary_email_sent_at: null,
    });

    // The old merge still fires these after phase 2: they must not email anyone.
    const email = await call('/recording/ready-email', { recordingId: 'rec_1' });
    expect(email.status).toBe(200);
    expect(await email.json()).toEqual({ ok: true, skipped: true, reason: 'not_ready' });
    const notify = await call('/recording/participant-notify', { recordingId: 'rec_1' });
    expect(notify.status).toBe(200);
    expect(await notify.json()).toEqual({ ok: true, skipped: true, reason: 'not_ready' });
    expect(calls.filter((c) => c.url.startsWith('https://api.resend.com/'))).toHaveLength(0);
    expect((await recordingRow())?.summary_email_sent_at).toBeNull();
    expect(await inviteNotifiedAt()).toBeNull();
  });

  it('applies phase 2 on a ready row: title, AI summary, then the ready emails', async () => {
    await call('/recording/complete-stt', phase1);
    const res = await call('/recording/complete-stt', phase2);
    expect(await res.json()).toEqual({ ok: true });
    expect(await recordingRow()).toEqual({
      status: 'ready',
      title: 'Old run title',
      transcript_markdown: phase1.transcriptMarkdown,
      ai_summary_markdown: phase2.aiSummaryMarkdown,
      merge_error: null,
      summary_email_sent_at: null,
    });

    expect(await (await call('/recording/ready-email', { recordingId: 'rec_1' })).json()).toEqual({ ok: true, sent: true });
    expect(await (await call('/recording/participant-notify', { recordingId: 'rec_1' })).json()).toEqual({ ok: true });
    expect(calls.filter((c) => c.url.startsWith('https://api.resend.com/'))).toHaveLength(2);
    expect((await recordingRow())?.summary_email_sent_at).toBeGreaterThan(0);
    expect(await inviteNotifiedAt()).toBeGreaterThan(0);
  });

  it('keeps an existing title and records a summary key failure on phase 2', async () => {
    await run(`UPDATE recordings SET title = 'Weekly sync' WHERE id = 'rec_1'`);
    await call('/recording/complete-stt', phase1);
    const res = await call('/recording/complete-stt', {
      recordingId: 'rec_1',
      at: T0 + 730,
      suggestedTitle: 'Generated title',
      aiSummaryError: OPENROUTER_KEY_REJECTED_CODE,
    });
    expect(await res.json()).toEqual({ ok: true });
    expect(await recordingRow()).toMatchObject({
      status: 'ready',
      title: 'Weekly sync',
      transcript_markdown: phase1.transcriptMarkdown,
      ai_summary_markdown: null,
    });
    expect((await recordingRow())?.merge_error).toBeTruthy();
  });

  it('a phase 1 still publishes the transcript on a processing row', async () => {
    await call('/recording/complete-stt', phase1);
    await call('/recording/requeue-stt', { webUserId: 'web_owner', workspaceId: 'ws_a', recordingId: 'rec_1' });
    const next = { recordingId: 'rec_1', at: T0 + 900, transcriptMarkdown: '**[0:00]** New transcript' };
    expect(await (await call('/recording/complete-stt', next)).json()).toEqual({ ok: true });
    expect(await recordingRow()).toMatchObject({ status: 'ready', transcript_markdown: next.transcriptMarkdown });
  });
});
