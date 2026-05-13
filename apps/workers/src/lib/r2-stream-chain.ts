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

/**
 * Lazy variant: each part's body is fetched only when the previous one ends. Keeps memory and
 * concurrent R2 connection count flat for very long recordings (e.g. 3-hour meetings with
 * thousands of parts) — never holds more than one open R2 fetch at a time.
 *
 * Factories return `null` to skip a missing part (the chain continues); throw to surface the error.
 */
export function chainLazyReadableByteStreams(
  factories: Array<() => Promise<ReadableStream<Uint8Array> | null>>
): ReadableStream<Uint8Array> {
  if (factories.length === 0) {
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
      while (partIdx < factories.length) {
        if (!reader) {
          const stream = await factories[partIdx]!();
          if (!stream) {
            partIdx++;
            continue;
          }
          reader = stream.getReader();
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
