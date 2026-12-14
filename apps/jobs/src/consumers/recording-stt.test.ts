import { describe, expect, it } from 'vitest';
import { segmentsFromPartStt } from './recording-stt';
import { serializeTimedPartStt } from './recording-part-stt';

describe('segmentsFromPartStt', () => {
  it('skips silent timed parts instead of leaking raw JSON into the transcript', () => {
    const segs = segmentsFromPartStt(
      [
        { partIndex: 0, text: serializeTimedPartStt([]) },
        { partIndex: 1, text: serializeTimedPartStt([{ startSec: 1, endSec: 3, text: 'hello there' }]) },
      ],
      undefined
    );
    expect(segs).toHaveLength(1);
    expect(segs[0]!.text).toBe('hello there');
    expect(segs[0]!.startMs).toBe(21_000);
    expect(segs.some((s) => s.text.includes('timed_segments_v1'))).toBe(false);
  });

  it('ignores a guessed wall clock shorter than the parts, so late parts keep their times', () => {
    const parts = [0, 1, 2, 3].map((i) => ({
      partIndex: i,
      text: serializeTimedPartStt([{ startSec: 2, endSec: 4, text: `part ${i}` }]),
    }));
    const segs = segmentsFromPartStt(parts, 30_000); // reconciler guessed 30 s; parts reach 64 s
    expect(segs.map((s) => s.startMs)).toEqual([2_000, 22_000, 42_000, 62_000]);
  });

  it('still trims times past the real end of the last part', () => {
    const segs = segmentsFromPartStt(
      [{ partIndex: 1, text: serializeTimedPartStt([{ startSec: 5, endSec: 19, text: 'tail' }]) }],
      30_000
    );
    expect(segs[0]!.startMs).toBe(25_000);
    expect(segs[0]!.endMs).toBe(30_000);
  });

  it('caps segment text at the Worker limit (64 000 chars)', () => {
    const huge = 'la '.repeat(30_000); // 90 000 chars, e.g. a model repetition loop
    const segs = segmentsFromPartStt(
      [
        { partIndex: 0, text: serializeTimedPartStt([{ startSec: 0, endSec: 20, text: huge }]) },
        { partIndex: 1, text: huge },
      ],
      undefined
    );
    expect(segs).toHaveLength(2);
    expect(segs.every((s) => s.text.length <= 64_000)).toBe(true);
  });

  it('keeps timeline gaps for missing parts and supports legacy plain rows', () => {
    const segs = segmentsFromPartStt(
      [
        { partIndex: 2, text: 'legacy words' },
        { partIndex: 0, text: '' },
      ],
      undefined
    );
    expect(segs).toEqual([{ text: 'legacy words', startMs: 40_000, endMs: 60_000, speakerLabel: undefined }]);
  });
});
