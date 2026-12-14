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
      expectedParts: 3,
    });
    expect(r.success).toBe(true);
    if (r.success && r.data.type === 'recording.transcription.requested') {
      expect(r.data.recordingId).toBe('rec-1');
      expect(r.data.expectedParts).toBe(3);
    }
  });

  it('accepts recording.part.transcription.queued', () => {
    const r = parseDomainEvent({
      type: 'recording.part.transcription.queued',
      workspaceId: '00000000-0000-4000-8000-000000000003',
      recordingId: 'rec-1',
      partIndex: 0,
      r2ObjectKey: 'recordings/ws/rec-1/part-00000.webm',
      idempotencyKey: 'rec-rec-1-part-0',
    });
    expect(r.success).toBe(true);
    if (r.success && r.data.type === 'recording.part.transcription.queued') {
      expect(r.data.partIndex).toBe(0);
      expect(r.data.r2ObjectKey).toContain('part-00000');
    }
  });

  it('accepts weekly digest events without a workspace id', () => {
    const batch = parseDomainEvent({
      type: 'weekly.digest.batch',
      recipients: [{ userId: 'u1', weekKey: '2026-12-19' }],
      idempotencyKey: 'weekly-digest-batch-1',
    });
    expect(batch.success).toBe(true);
    const one = parseDomainEvent({
      type: 'weekly.digest.requested',
      userId: 'u1',
      weekKey: '2026-12-19',
      idempotencyKey: 'weekly-digest-u1-2026-12-19',
    });
    expect(one.success).toBe(true);
    expect(
      parseDomainEvent({ type: 'weekly.digest.requested', userId: 'u1', weekKey: 'next week', idempotencyKey: 'k' })
        .success
    ).toBe(false);
  });
});
