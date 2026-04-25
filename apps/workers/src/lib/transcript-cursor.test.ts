import { describe, expect, it } from 'vitest';
import { parseTranscriptStreamCursor } from './transcript-cursor';

describe('parseTranscriptStreamCursor', () => {
  it('parses Last-Event-ID s-N', () => {
    expect(parseTranscriptStreamCursor('s-1', null)).toBe(1);
  });
  it('uses after query', () => {
    expect(parseTranscriptStreamCursor(undefined, '0')).toBe(0);
  });
  it('defaults to -1', () => {
    expect(parseTranscriptStreamCursor(undefined, undefined)).toBe(-1);
  });
});
