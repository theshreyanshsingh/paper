/**
 * Capture-time invite list: extension + worker enforce the same ceiling.
 * Change this single constant to adjust the limit product-wide.
 */
export const MAX_RECORDING_PARTICIPANT_EMAILS = 20;

/** Client-side sanity check before add; Worker uses stricter validation. */
export function normalizeParticipantEmail(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s || s.length > 320) {
    return null;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
    return null;
  }
  return s;
}
