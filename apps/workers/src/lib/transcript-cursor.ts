/**
 * `Last-Event-ID: s-2` (segment id) or `?afterSequence=1` (exclusive lower bound, same as Last-Event-ID s-1).
 */
export function parseTranscriptStreamCursor(
  lastEventId: string | undefined,
  afterQuery: string | null | undefined
): number {
  if (lastEventId?.trim()) {
    const s = lastEventId.trim();
    if (s.startsWith('s-')) {
      const n = Number.parseInt(s.slice(2), 10);
      if (Number.isFinite(n)) return n;
    }
  }
  if (afterQuery) {
    const n = Number.parseInt(afterQuery, 10);
    if (Number.isFinite(n)) return n;
  }
  return -1;
}
