/**
 * Buffers a request body while counting bytes, and stops reading as soon as it passes `maxBytes`.
 * Unlike `new Response(body).arrayBuffer()` this bounds memory even when the client sent no (or a
 * false) `Content-Length`, e.g. chunked uploads.
 */
export async function readBodyWithLimit(
  body: ReadableStream<Uint8Array> | null | undefined,
  maxBytes: number
): Promise<{ ok: true; buf: ArrayBuffer } | { ok: false; tooLarge: true }> {
  if (body == null) {
    return { ok: true, buf: new ArrayBuffer(0) };
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel('body too large');
      } catch {
        /* noop */
      }
      return { ok: false, tooLarge: true };
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, buf: out.buffer };
}
