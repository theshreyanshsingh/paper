export const STORAGE_FOLLOWUPS = 'paper-ai-follow-ups-enabled';

export function readFollowUpsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  const raw = window.localStorage.getItem(STORAGE_FOLLOWUPS);
  if (raw === null || raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  return true;
}

export function writeFollowUpsEnabled(on: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_FOLLOWUPS, on ? 'true' : 'false');
  window.dispatchEvent(new Event('paper:followups-pref'));
}
