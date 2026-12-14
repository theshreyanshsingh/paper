import { describe, expect, it } from 'vitest';
import { parseTimedTranscriptJson } from './openrouter-stt';

describe('parseTimedTranscriptJson', () => {
  it('parses the documented schema', () => {
    expect(parseTimedTranscriptJson('{"segments":[{"startSec":1,"endSec":3,"text":" hi "}]}')).toEqual([
      { startSec: 1, endSec: 3, text: 'hi' },
    ]);
  });

  it('accepts numeric strings and start/end aliases', () => {
    expect(
      parseTimedTranscriptJson('{"segments":[{"startSec":"0.5","endSec":"2","text":"a"},{"start":4,"end":"6.5","text":"b"}]}')
    ).toEqual([
      { startSec: 0.5, endSec: 2, text: 'a' },
      { startSec: 4, endSec: 6.5, text: 'b' },
    ]);
  });

  it('returns [] for an explicit no-speech reply', () => {
    expect(parseTimedTranscriptJson('```json\n{"segments":[]}\n```')).toEqual([]);
  });

  it('returns null (fallback) when rows have text but no usable times', () => {
    expect(parseTimedTranscriptJson('{"segments":[{"startSec":"0:05","endSec":"0:09","text":"words"}]}')).toBeNull();
    expect(parseTimedTranscriptJson('{"segments":[{"text":"words"}]}')).toBeNull();
  });

  it('returns null for non-JSON or JSON null', () => {
    expect(parseTimedTranscriptJson('hello there')).toBeNull();
    expect(parseTimedTranscriptJson('null')).toBeNull();
  });
});
