import { describe, it, expect, vi } from 'vitest';

// These tests cover the graph, not vector search: with no OpenRouter key the search tool returns no
// hits. Without this, a DATABASE_URL (CI's Postgres) makes it ask the Worker for the workspace key,
// and CI has no Worker.
vi.mock('../../lib/openrouter-key', () => ({ resolveOpenRouterCredential: async () => null }));
import { createMeetingGraphPostgres } from './create-graph';

describe('createMeetingGraphPostgres', () => {
  it('sets up PostgresSaver and can invoke twice (skip when DB unreachable)', async () => {
    if (!process.env.DATABASE_URL) {
      expect(true).toBe(true);
      return;
    }
    let g: Awaited<ReturnType<typeof createMeetingGraphPostgres>>;
    try {
      g = await createMeetingGraphPostgres();
    } catch (e) {
      const s = String(e);
      if (s.includes('ECONNREFUSED') || s.includes('connect')) {
        expect(true).toBe(true);
        return;
      }
      throw e;
    }
    const thread = 'test-ws-pg:test-meeting-1';
    const a = await g.invoke(
      { meetingId: 'test-meeting-1', workspaceId: 'test-ws-pg', messages: ['first'] },
      { configurable: { thread_id: thread } }
    );
    const b = await g.invoke(
      { meetingId: 'test-meeting-1', workspaceId: 'test-ws-pg', messages: ['second turn'] },
      { configurable: { thread_id: thread } }
    );
    const ma = (a as { messages?: string[] }).messages;
    const mb = (b as { messages?: string[] }).messages;
    expect(Array.isArray(ma) && Array.isArray(mb)).toBe(true);
  });
});
