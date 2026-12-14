import { describe, expect, it } from 'vitest';
import { formatMomentTime, momentsBySegment, segmentForMoment } from './recording-moments';

const segs = [
  { id: 'a', startMs: 0, endMs: 4_000, text: 'Hello' },
  { id: 'b', startMs: 5_000, endMs: 9_000, text: 'We decided to ship Friday' },
  { id: 'c', startMs: 40_000, endMs: 42_000, text: 'Later' },
];

describe('recording moments', () => {
  it('formats on the transcript clock', () => {
    expect(formatMomentTime(0)).toBe('0:00');
    expect(formatMomentTime(65_400)).toBe('1:05');
    expect(formatMomentTime(3_726_000)).toBe('1:02:06');
  });

  it('points at the line being spoken, else the line just before', () => {
    expect(segmentForMoment(6_000, segs)?.id).toBe('b');
    expect(segmentForMoment(12_000, segs)?.id).toBe('b'); // marked 3 s after the line ended
    expect(segmentForMoment(30_000, segs)).toBeNull(); // nothing said in the 15 s before
    expect(segmentForMoment(41_000, segs)?.id).toBe('c');
  });

  it('groups moments by line', () => {
    const map = momentsBySegment(
      [
        { id: 'm1', offsetMs: 6_000, label: null },
        { id: 'm2', offsetMs: 8_000, label: null },
        { id: 'm3', offsetMs: 30_000, label: null },
      ],
      segs
    );
    expect(map.get('b')?.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(map.size).toBe(1);
    expect(momentsBySegment(undefined, segs).size).toBe(0);
  });
});
