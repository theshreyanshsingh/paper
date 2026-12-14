import { describe, expect, it } from 'vitest';
import { readBodyWithLimit } from './read-body-limited';

function streamOf(chunks: number[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const n of chunks) controller.enqueue(new Uint8Array(n).fill(7));
      controller.close();
    },
  });
}

describe('readBodyWithLimit', () => {
  it('buffers a body within the limit', async () => {
    const r = await readBodyWithLimit(streamOf([3, 4]), 10);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.buf.byteLength).toBe(7);
  });
  it('rejects once the running total passes the limit', async () => {
    const r = await readBodyWithLimit(streamOf([6, 6, 6]), 10);
    expect(r.ok).toBe(false);
  });
  it('treats a null body as empty', async () => {
    const r = await readBodyWithLimit(null, 10);
    expect(r.ok && r.buf.byteLength).toBe(0);
  });
});
