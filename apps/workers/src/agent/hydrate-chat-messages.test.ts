import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { insertAssistantJson, insertUserMessage } from './store';
import { loadOpenAiMessagesForModel } from './hydrate-chat-messages';
import type { PaperBindings } from '../types';

/**
 * History replay budget for attached meetings, against a real D1. Viewer `u_viewer` asks in their own
 * workspace `ws_personal`; `rec_shared` lives in `ws_host` (they are not a member) and was shared with them.
 */
const T0 = 1_765_000_000;
const SHARED_TRANSCRIPT = 'SHARED-TRANSCRIPT-BODY';
const SHARED_SUMMARY = 'SHARED-STORED-SUMMARY';
const PERSONAL_TRANSCRIPT = 'PERSONAL-TRANSCRIPT-BODY';

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
  env = { DB: db } as unknown as PaperBindings;
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function run(sql: string, ...binds: unknown[]): Promise<void> {
  await db.prepare(sql).bind(...binds).run();
}

beforeEach(async () => {
  for (const t of ['agent_threads', 'recording_shares', 'recordings', 'workspace_members', 'workspaces', 'organizations', 'users']) {
    await run(`DELETE FROM ${t}`);
  }
  for (const id of ['u_viewer', 'u_owner']) {
    await run(`INSERT INTO users (id, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)`, id, `${id}@example.com`, T0);
  }
  for (const [ws, user] of [
    ['ws_personal', 'u_viewer'],
    ['ws_host', 'u_owner'],
  ]) {
    await run(`INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?1, ?1, ?1, ?2, ?2)`, `org_${ws}`, T0);
    await run(
      `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?1, ?1, ?3, ?3)`,
      ws,
      `org_${ws}`,
      T0
    );
    await run(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)`,
      `${ws}:${user}`,
      ws,
      user,
      T0
    );
  }
  for (const [id, ws, owner, transcript, summary] of [
    ['rec_shared', 'ws_host', 'u_owner', SHARED_TRANSCRIPT, SHARED_SUMMARY],
    ['rec_personal', 'ws_personal', 'u_viewer', PERSONAL_TRANSCRIPT, null],
  ]) {
    await run(
      `INSERT INTO recordings (id, workspace_id, user_id, title, capture_mode, status, started_at, created_at, updated_at, transcript_markdown, ai_summary_markdown)
       VALUES (?1, ?2, ?3, ?1, 'audio', 'ready', ?4, ?4, ?4, ?5, ?6)`,
      id,
      ws,
      owner,
      T0,
      transcript,
      summary
    );
  }
  await run(
    `INSERT INTO recording_shares (id, recording_id, workspace_id, shared_with_user_id, created_at)
     VALUES ('sh1', 'rec_shared', 'ws_host', 'u_viewer', ?1)`,
    T0
  );
  await run(
    `INSERT INTO agent_threads (id, workspace_id, created_by_user_id, title, status, continuation_revision, created_at, updated_at)
     VALUES ('th', 'ws_personal', 'u_viewer', 'th', 'idle', 0, ?1, ?1)`,
    T0
  );
});

/** User turns in order (each followed by an assistant answer except the last); returns the user contents. */
async function replay(turns: Array<{ text: string; recordingIds?: string[] }>): Promise<string[]> {
  for (const [i, turn] of turns.entries()) {
    await insertUserMessage(db, 'th', turn, undefined, T0 + i);
    if (i < turns.length - 1) await insertAssistantJson(db, 'th', { text: `Answer ${i}` }, T0 + i);
  }
  const messages = await loadOpenAiMessagesForModel(db, env, 'ws_personal', 'u_viewer', 'th');
  return messages.filter((m) => m.role === 'user').map((m) => String(m.content));
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('loadOpenAiMessagesForModel: attached meetings', () => {
  it('gives a shared meeting its transcript only in recent turns, and its stored summary in older ones', async () => {
    const users = await replay([
      { text: 'Q1', recordingIds: ['rec_shared'] },
      { text: 'Q2' },
      { text: 'Q3' },
      { text: 'Q4', recordingIds: ['rec_shared'] },
      { text: 'Q5' },
    ]);
    // Q4 is one of the two newest turns: the full block, once in the whole history.
    expect(users[3]).toContain(SHARED_TRANSCRIPT);
    expect(count(users.join('\n'), SHARED_TRANSCRIPT)).toBe(1);
    // Q1 attached the same meeting again later: a reference only, not even the summary.
    expect(users[0]).toContain('Attached again in a later message');
    expect(users[0]).not.toContain(SHARED_SUMMARY);
  });

  it('keeps only the stored summary of a shared meeting attached in an older turn', async () => {
    const users = await replay([{ text: 'Q1', recordingIds: ['rec_shared', 'rec_personal'] }, { text: 'Q2' }, { text: 'Q3' }]);
    expect(users[0]).not.toContain(SHARED_TRANSCRIPT);
    expect(users[0]).toContain(SHARED_SUMMARY);
    expect(users[0]).toContain('Shared with the user from another workspace');
    // A same-workspace meeting gets the placeholder the recording tools can follow.
    expect(users[0]).not.toContain(PERSONAL_TRANSCRIPT);
    expect(users[0]).toContain('paper_get_recording_transcript');
  });

  it('expands a meeting attached twice in the same or in both recent turns only once', async () => {
    const users = await replay([
      { text: 'Q1', recordingIds: ['rec_personal', 'rec_shared', 'rec_personal'] },
      { text: 'Q2', recordingIds: ['rec_shared'] },
    ]);
    expect(count(users[0]!, PERSONAL_TRANSCRIPT)).toBe(1);
    expect(users[0]).not.toContain(SHARED_TRANSCRIPT);
    expect(users[1]).toContain(SHARED_TRANSCRIPT);
    expect(count(users.join('\n'), SHARED_TRANSCRIPT)).toBe(1);
  });

  it('bounds the context of a long thread that keeps re-attaching a shared meeting', async () => {
    await run(`UPDATE recordings SET transcript_markdown = ?1 WHERE id = 'rec_shared'`, `${SHARED_TRANSCRIPT} ${'x'.repeat(10_000)}`);
    const turns = Array.from({ length: 12 }, (_, i) => ({ text: `Q${i}`, recordingIds: ['rec_shared'] }));
    const users = await replay(turns);
    expect(count(users.join('\n'), SHARED_TRANSCRIPT)).toBe(1);
    // One transcript (~10k) plus short references, instead of twelve transcripts.
    expect(users.join('\n').length).toBeLessThan(15_000);
  });
});
