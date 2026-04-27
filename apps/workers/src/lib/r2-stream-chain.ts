/**
 * Concatenates R2/HTTP part bodies in order without materializing the full file in memory.
 * Used for MediaRecorder time-slice WebM (first chunk has EBML init; rest are stream continuation).
 */
export function chainReadableByteStreams(streams: ReadableStream<Uint8Array>[]): ReadableStream<Uint8Array> {
  if (streams.length === 0) {
    return new ReadableStream({
      start(controller) {
        controller.close();
      },
    });
  }

  let partIdx = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  return new ReadableStream({
    async pull(controller) {
      while (partIdx < streams.length) {
        if (!reader) {
          reader = streams[partIdx]!.getReader();
        }
        const { done, value } = await reader.read();
        if (done) {
          reader.releaseLock();
          reader = null;
          partIdx++;
          continue;
        }
        controller.enqueue(value);
        return;
      }
      controller.close();
    },
    cancel(reason) {
      return reader?.cancel(reason);
    },
  });
}
