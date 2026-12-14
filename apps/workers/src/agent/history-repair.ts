/**
 * Helpers that make persisted chat history safe to replay to an OpenAI-compatible provider.
 */

/** Max persisted rows replayed to the model per run (newest rows win). */
export const HISTORY_ROW_LIMIT = 160;

/**
 * SQL selecting the newest `?2` rows for thread `?1`, returned oldest → newest.
 * (A plain `ORDER BY sort_key ASC LIMIT n` would drop the newest messages on long threads.)
 */
export const LATEST_HISTORY_ROWS_SQL = `SELECT role, content_json FROM (
     SELECT role, content_json, sort_key FROM agent_messages
     WHERE thread_id = ?1
     ORDER BY sort_key DESC
     LIMIT ?2
   ) ORDER BY sort_key ASC`;

/**
 * After windowing to the latest N rows, the window may begin mid-turn (assistant tool_calls or
 * tool rows whose partner rows were cut). Drop leading rows until the first `user` row.
 */
export function dropLeadingRowsUntilUser<T extends { role: string }>(rows: T[]): T[] {
  const idx = rows.findIndex((r) => r.role === 'user');
  if (idx >= 0) return rows.slice(idx);
  // No user row in the window (pathological): at least never start with orphan tool rows.
  const firstNonTool = rows.findIndex((r) => r.role !== 'tool');
  return firstNonTool >= 0 ? rows.slice(firstNonTool) : [];
}

/** Parse a stored `content_json` value; returns null for malformed / non-object rows. */
export function parseContentJson(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string') return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return v != null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const INTERRUPTED_TOOL_RESULT = 'Tool call was interrupted.';

function toolCallIdsOf(m: Record<string, unknown>): string[] {
  const tcs = m.tool_calls;
  if (!Array.isArray(tcs)) return [];
  const out: string[] = [];
  for (const tc of tcs as unknown[]) {
    const id = (tc as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && id.length > 0) out.push(id);
  }
  return out;
}

/**
 * Providers reject histories where an assistant `tool_calls` entry has no matching `tool` message
 * (e.g. the run died mid-tool). For every such dangling id, inject a stub tool result right after
 * the assistant's tool-result run. Orphan `tool` rows that answer no preceding call are dropped.
 */
export function repairToolCallPairs(messages: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  let i = 0;
  while (i < messages.length) {
    const m = messages[i]!;
    if (m.role === 'tool') {
      // Orphan tool row (no preceding assistant tool_calls run) — drop.
      i += 1;
      continue;
    }
    out.push(m);
    i += 1;
    if (m.role !== 'assistant') continue;
    const ids = toolCallIdsOf(m);
    if (ids.length === 0) continue;
    const pending = new Set(ids);
    while (i < messages.length && messages[i]!.role === 'tool') {
      const t = messages[i]!;
      const tid = typeof t.tool_call_id === 'string' ? t.tool_call_id : '';
      if (pending.has(tid)) {
        pending.delete(tid);
        out.push(t);
      }
      i += 1;
    }
    for (const id of ids) {
      if (pending.has(id)) {
        out.push({ role: 'tool', tool_call_id: id, content: INTERRUPTED_TOOL_RESULT });
        pending.delete(id);
      }
    }
  }
  return out;
}
