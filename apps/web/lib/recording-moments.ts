/** Moments the recorder marked while recording (extension 1.2.0+), placed on the transcript. */
export type RecordingMoment = { id: string; offsetMs: number; label: string | null };
type Segment = { id: string; startMs: number; endMs: number; text: string };

/** `m:ss`, or `h:mm:ss` past an hour (the transcript's clock). */
export function formatMomentTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** How far back a moment still belongs to the line before it (people mark right after hearing it). */
const LOOKBACK_MS = 15_000;

/**
 * The transcript line a moment points at: the line being spoken then, else the last line that
 * started up to 15 s before it (the mark usually comes just after the words). Null when silent.
 */
export function segmentForMoment<T extends Segment>(offsetMs: number, segments: readonly T[]): T | null {
  let best: T | null = null;
  for (const s of segments) {
    if (s.startMs <= offsetMs && offsetMs < s.endMs) return s;
    if (s.startMs <= offsetMs && offsetMs - s.startMs <= LOOKBACK_MS && (!best || s.startMs > best.startMs)) {
      best = s;
    }
  }
  return best;
}

/** Segment id → moments pointing at it, for the markers in the transcript list. */
export function momentsBySegment(
  moments: readonly RecordingMoment[] | undefined,
  segments: readonly Segment[]
): Map<string, RecordingMoment[]> {
  const out = new Map<string, RecordingMoment[]>();
  for (const m of moments ?? []) {
    const seg = segmentForMoment(m.offsetMs, segments);
    if (!seg) continue;
    const list = out.get(seg.id) ?? [];
    list.push(m);
    out.set(seg.id, list);
  }
  return out;
}
