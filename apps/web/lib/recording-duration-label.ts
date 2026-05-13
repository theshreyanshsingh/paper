/**
 * Best-effort duration in seconds: STT timestamps often use part-count × time-slice (too long);
 * wall clock and decoded media are usually closer to real length. Use the minimum of available signals.
 */
function transcriptLooksPaddedVsWallOrMedia(
  transcriptEndSec: number,
  wallClockSec: number | null,
  mediaSec: number | null
): boolean {
  if (wallClockSec != null && wallClockSec > 0 && transcriptEndSec > wallClockSec * 1.2) {
    return true;
  }
  if (
    (wallClockSec == null || wallClockSec <= 0) &&
    mediaSec != null &&
    mediaSec > 0 &&
    transcriptEndSec > mediaSec * 1.2
  ) {
    return true;
  }
  /** Decoded media length is the best ground truth when STT segment end timestamps span the whole container. */
  if (mediaSec != null && mediaSec > 0 && transcriptEndSec > mediaSec * 1.22) {
    return true;
  }
  /** Wall clock often matches real capture length even when STT timelines are stretched (e.g. 32s vs ~4s wall). */
  if (
    wallClockSec != null &&
    wallClockSec > 0 &&
    transcriptEndSec > wallClockSec + 10 &&
    transcriptEndSec > wallClockSec * 1.12
  ) {
    return true;
  }
  /** Segment end timestamp far above wall (e.g. 12s transcript vs ~4s capture). */
  if (
    wallClockSec != null &&
    wallClockSec > 0 &&
    transcriptEndSec > wallClockSec * 1.35
  ) {
    return true;
  }
  return false;
}

export function resolveRecordingDurationSeconds(input: {
  transcriptEndSec: number | null;
  wallClockSec: number | null;
  mediaSec: number | null;
}): number | null {
  const wall = input.wallClockSec;
  const media = input.mediaSec;
  if (media != null && Number.isFinite(media) && media > 0) {
    return media;
  }
  if (wall != null && Number.isFinite(wall) && wall > 0) {
    return wall;
  }
  const candidates: number[] = [];
  const t = input.transcriptEndSec;
  if (t != null && Number.isFinite(t) && t > 0) {
    if (!transcriptLooksPaddedVsWallOrMedia(t, input.wallClockSec, input.mediaSec)) {
      candidates.push(t);
    }
  }
  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

/** Human-readable recording length for UI labels (header, meeting cards). */
export function formatRecordingDurationLabel(seconds: number): string {
  const s = Math.max(0, seconds);
  if (s < 60) {
    const r = Math.max(1, Math.round(s));
    return r === 1 ? '1 sec' : `${r} sec`;
  }
  const mTotal = Math.floor(s / 60);
  const secR = Math.round(s % 60);
  if (mTotal < 60) {
    if (secR === 0) return `${mTotal} min`;
    return `${mTotal} min ${secR} sec`;
  }
  const h = Math.floor(mTotal / 60);
  const m = mTotal % 60;
  return `${h} hr ${m} min`;
}
