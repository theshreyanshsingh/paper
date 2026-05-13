
const enc = new TextEncoder();

/** Standard SSE framing for Worker `Response` streams. */
export function sseHeaders(): HeadersInit {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  };
}

/**
 * Persist-before-send envelope: caller awaits the D1 write before flushing the SSE chunk so a
 * reconnect after the chunk reached the client can be replayed from `agent_stream_events`.
 * Used for tool / status / final events; **not** used for hot-path `assistant_delta` tokens.
 */
export async function sseJsonEnvelope(
  writer: WritableStreamDefaultWriter<Uint8Array>,
  payloadJson: string,
  persistFirst: Promise<void>
): Promise<void> {
  await persistFirst;
  await writer.write(enc.encode(`data: ${payloadJson}\n\n`));
}

/**
 * Write a single SSE event without persistence. Used for `assistant_delta` chunks so token
 * streaming is not paused by a D1 round-trip per flush. Replay of an interrupted run rebuilds
 * the text from the final persisted `assistant_message` instead.
 */
export function sseJsonFrame(
  writer: WritableStreamDefaultWriter<Uint8Array>,
  payloadJson: string
): Promise<void> {
  return writer.write(enc.encode(`data: ${payloadJson}\n\n`));
}

export function sseHeartbeat(writer: WritableStreamDefaultWriter<Uint8Array>): Promise<void> {
  return writer.write(enc.encode(': hb\n\n'));
}
