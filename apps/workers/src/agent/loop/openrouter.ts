/** OpenRouter OpenAI-compatible chat completions (streaming SSE). */

export type AccumulatedAssistantToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

export type AccumulatedAssistant = {
  role: 'assistant';
  content?: string | null;
  tool_calls?: AccumulatedAssistantToolCall[];
};

/** Abort the upstream stream if no bytes arrive for this long (stalled provider connection). */
export const OPENROUTER_STREAM_IDLE_TIMEOUT_MS = 90_000;

const STREAM_IDLE_ERROR_NAME = 'StreamIdleTimeoutError';

function streamIdleTimeoutError(ms: number): Error {
  const e = new Error(`OpenRouter stream idle for ${Math.round(ms / 1000)}s`);
  e.name = STREAM_IDLE_ERROR_NAME;
  return e;
}

async function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleMs: number
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(streamIdleTimeoutError(idleMs)), idleMs);
  });
  try {
    return await Promise.race([reader.read(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Parse ReadableStream produced by fetch(... stream:true). Emits parsed JSON chunks and [DONE]. */
export async function* parseOpenAiSseBody(
  body: ReadableStream<Uint8Array>,
  opts?: { idleTimeoutMs?: number }
): AsyncGenerator<{ json: Record<string, unknown> } | { doneMarker: true }> {
  const idleMs = opts?.idleTimeoutMs ?? OPENROUTER_STREAM_IDLE_TIMEOUT_MS;
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let finished = false;

  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await readWithIdleTimeout(reader, idleMs);
      } catch (err) {
        if (err instanceof Error && err.name === STREAM_IDLE_ERROR_NAME) {
          try {
            await reader.cancel(err);
          } catch {
            /* noop */
          }
        }
        throw err;
      }
      const { value, done } = chunk;
      if (done) {
        finished = true;
        break;
      }
      buf += dec.decode(value, { stream: true });
      const parts = buf.split('\n');
      buf = parts.pop() ?? '';
      for (const line of parts) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const payload = t.slice('data:'.length).trimStart();
        if (payload === '[DONE]') {
          yield { doneMarker: true };
          continue;
        }
        try {
          const json = JSON.parse(payload) as Record<string, unknown>;
          yield { json };
        } catch {
          /* skip bad line */
        }
      }
    }
  } finally {
    if (!finished) {
      // Consumer stopped early (break / throw): release the upstream connection.
      reader.cancel().catch(() => undefined);
    }
    try {
      reader.releaseLock();
    } catch {
      /* noop */
    }
  }
}

/** Replace unparseable / non-object tool-call `arguments` with `'{}'` so persisted history stays valid. */
export function sanitizeToolCallArguments(calls: AccumulatedAssistantToolCall[]): AccumulatedAssistantToolCall[] {
  return calls.map((tc) => {
    const args = tc.function?.arguments ?? '';
    let ok = false;
    try {
      const v = JSON.parse(args) as unknown;
      ok = v != null && typeof v === 'object' && !Array.isArray(v);
    } catch {
      ok = false;
    }
    return ok ? tc : { ...tc, function: { ...tc.function, arguments: '{}' } };
  });
}

export type ToolPiece = { index: number; id: string; name: string; arguments: string };

export function extractDelta(chunk: Record<string, unknown>): {
  finishReason?: string;
  deltaText?: string;
  deltaToolPieces: ToolPiece[];
} {
  const choices = chunk.choices as Array<Record<string, unknown>> | undefined;
  const fin = choices?.[0]?.finish_reason;
  const finishReason = typeof fin === 'string' ? fin : undefined;
  const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
  if (!delta) {
    return { finishReason, deltaText: undefined, deltaToolPieces: [] };
  }
  const ct = delta.content;
  const deltaText = typeof ct === 'string' && ct.length > 0 ? ct : undefined;
  const raw = delta.tool_calls as Array<Record<string, unknown>> | undefined;
  const deltaToolPieces: ToolPiece[] = [];
  if (!raw?.length) {
    return { finishReason, deltaText, deltaToolPieces };
  }
  for (const t of raw) {
    const index = typeof t.index === 'number' ? t.index : 0;
    const fc = (t.function as Record<string, unknown> | undefined) ?? {};
    const id = typeof t.id === 'string' ? t.id : '';
    const nameChunk = typeof fc.name === 'string' ? fc.name : '';
    const argsChunk = typeof fc.arguments === 'string' ? fc.arguments : '';
    deltaToolPieces.push({ index, id, name: nameChunk, arguments: argsChunk });
  }
  return { finishReason, deltaText, deltaToolPieces };
}

export function mergeToolPieces(
  acc: Map<number, { id: string; name: string; arguments: string }>,
  pieces: ToolPiece[]
): void {
  for (const p of pieces) {
    const cur =
      acc.get(p.index) ?? {
        id: '',
        name: '',
        arguments: '',
      };
    if (p.id.length > 0) cur.id = p.id;
    cur.name += p.name;
    cur.arguments += p.arguments;
    acc.set(p.index, cur);
  }
}

export function finalizeToolsFromAccumulator(
  acc: Map<number, { id: string; name: string; arguments: string }>
): NonNullable<AccumulatedAssistant['tool_calls']> {
  const idxs = [...acc.keys()].sort((a, b) => a - b);
  return idxs.map((idx) => {
    const t = acc.get(idx)!;
    return {
      id: t.id || crypto.randomUUID(),
      type: 'function' as const,
      function: { name: t.name, arguments: t.arguments || '{}' },
    };
  });
}
