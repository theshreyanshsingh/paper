import { describe, expect, it } from 'vitest';
import { parseDomainEvent } from './domain';

describe('parseDomainEvent', () => {
  it('accepts recording.transcription.requested', () => {
    const r = parseDomainEvent({
      type: 'recording.transcription.requested',
      workspaceId: '00000000-0000-4000-8000-000000000003',
      recordingId: 'rec-1',
      r2Prefix: 'recordings/ws/rec-1',
      idempotencyKey: 'k1',
      occurredAt: new Date().toISOString(),
    });
    expect(r.success).toBe(true);
    if (r.success && r.data.type === 'recording.transcription.requested') {
      expect(r.data.recordingId).toBe('rec-1');
    }
  });
});
