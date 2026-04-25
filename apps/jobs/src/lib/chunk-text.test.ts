import { describe, expect, it } from 'vitest';
import { chunkTextForEmbedding } from './chunk-text';

describe('chunkTextForEmbedding', () => {
  it('returns single chunk for short text', () => {
    expect(chunkTextForEmbedding('hello')).toEqual(['hello']);
  });
  it('splits long text with overlap', () => {
    const t = 'a'.repeat(500);
    const c = chunkTextForEmbedding(t, 100, 20);
    expect(c.length).toBeGreaterThan(1);
    c.forEach((ch) => expect(ch.length).toBeLessThanOrEqual(100));
  });
});
