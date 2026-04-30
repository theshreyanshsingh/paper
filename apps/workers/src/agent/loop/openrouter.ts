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

/** Parse ReadableStream produced by fetch(... stream:true). Emits parsed JSON chunks and [DONE]. */
export async function* parseOpenAiSseBody(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<{ json: Record<string, unknown> } | { doneMarker: true }> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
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
    reader.releaseLock();
  }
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
