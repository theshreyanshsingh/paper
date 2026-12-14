import { describe, expect, it } from 'vitest';
import { splitTranscriptIntoChunks } from './openrouter-recording-summary';

describe('splitTranscriptIntoChunks', () => {
  it('splits on line boundaries without dropping any text', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `[${i}:00] line ${i} ${'x'.repeat(30)}`);
    const text = lines.join('\n');
    const chunks = splitTranscriptIntoChunks(text, 200);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 200)).toBe(true);
    expect(chunks.join('\n')).toBe(text);
  });

  it('hard-splits a single line longer than a chunk', () => {
    const chunks = splitTranscriptIntoChunks('a'.repeat(450), 200);
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 50]);
  });
});
