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
