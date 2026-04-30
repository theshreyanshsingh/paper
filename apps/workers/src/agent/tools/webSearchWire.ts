/** Max queries included on the wire for dashboard “Researching” rotation. */
export const WEB_SEARCH_WIRE_QUERY_CAP = 36;

/**
 * Parse `paper_web_search` tool arguments for SSE `tool_start` (exact queries for UI rotation).
 */
export function extractWebSearchToolWire(argumentsRaw?: string): {
  researchQueries?: string[];
} {
  if (!argumentsRaw?.trim()) return {};
  try {
    const j = JSON.parse(argumentsRaw) as { query?: unknown; queries?: unknown };
    const listRaw = Array.isArray(j.queries) ? j.queries : [];
    const strings = listRaw
      .filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
      .map((x) => x.replace(/\s+/g, ' ').trim().slice(0, 520));

    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const s of strings) {
      const k = s.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      deduped.push(s);
      if (deduped.length >= WEB_SEARCH_WIRE_QUERY_CAP) break;
    }
    if (deduped.length > 0) return { researchQueries: deduped };

    const q = typeof j.query === 'string' ? j.query.replace(/\s+/g, ' ').trim().slice(0, 520) : '';
    if (q) return { researchQueries: [q] };
  } catch {
    /* ignore */
  }
  return {};
}
