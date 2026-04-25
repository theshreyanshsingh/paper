import { describe, it, expect } from 'vitest';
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
