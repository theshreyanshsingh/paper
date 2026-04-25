import { describe, it, expect } from 'vitest';
import { transcriptSseDataSchema } from '@paper/shared';

/** Contract test for one SSE frame (mock stream / client parsers). */
describe('transcript SSE segment line', () => {
  it('produces `id` + `data` lines the plan expects for resume (Last-Event-ID)', () => {
    const payload = transcriptSseDataSchema.parse({
      type: 'segment',
      meetingId: 'm1',
      segmentId: 's1',
      sequence: 3,
      text: 'hello',
      startMs: 0,
      endMs: 100,
    });
    if (payload.type !== 'segment') {
      throw new Error('expected segment');
    }
    const id = `s-${payload.sequence}`;
    const line = `id: ${id}\ndata: ${JSON.stringify(payload)}\n\n`;
    expect(line).toContain('id: s-3');
    expect(line).toContain('"sequence":3');
  });
});
