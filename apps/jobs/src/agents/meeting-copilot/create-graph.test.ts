import { describe, it, expect, vi } from 'vitest';

// These tests cover the graph, not vector search: with no OpenRouter key the search tool returns no
// hits. Without this, a DATABASE_URL (CI's Postgres) makes it ask the Worker for the workspace key,
// and CI has no Worker.
vi.mock('../../lib/openrouter-key', () => ({ resolveOpenRouterCredential: async () => null }));
import { runMeetingGraphOnce } from './create-graph';

describe('createMeetingGraph', () => {
  it('returns a response for a barge-in style question', async () => {
    const r = await runMeetingGraphOnce({
      meetingId: 'm1',
      workspaceId: 'w1',
      liveTail: 'Alice: let us ship. Bob: agreed.',
      lastUser: 'What was decided?',
    });
    const msgs = (r as { messages?: string[] }).messages;
    expect(Array.isArray(msgs)).toBe(true);
    expect(msgs?.join(' ')).toMatch(/m1/);
  });

  it('second invoke simulates a new barge-in turn (new latest user text wins)', async () => {
    const a = await runMeetingGraphOnce({
      meetingId: 'm1',
      workspaceId: 'w1',
      lastUser: 'First question',
    });
    const b = await runMeetingGraphOnce({
      meetingId: 'm1',
      workspaceId: 'w1',
      lastUser: 'Interrupt — what is the blockers list?',
    });
    const aText = (a as { messages?: string[] }).messages?.join(' ') ?? '';
    const bText = (b as { messages?: string[] }).messages?.join(' ') ?? '';
    expect(aText).toMatch(/First question/);
    expect(bText).toMatch(/Interrupt/);
    expect(bText).toMatch(/blockers/);
  });
});
