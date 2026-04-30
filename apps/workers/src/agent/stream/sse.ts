
const enc = new TextEncoder();

/** Standard SSE framing for Worker `Response` streams. */
export function sseHeaders(): HeadersInit {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  };
}

/** One SSE event; caller awaits `persistFirst` before emitting. */
export async function sseJsonEnvelope(
  writer: WritableStreamDefaultWriter<Uint8Array>,
  payloadJson: string,
  persistFirst: Promise<void>
): Promise<void> {
  await persistFirst;
  await writer.write(enc.encode(`data: ${payloadJson}\n\n`));
}

export function sseHeartbeat(writer: WritableStreamDefaultWriter<Uint8Array>): Promise<void> {
  return writer.write(enc.encode(': hb\n\n'));
}
