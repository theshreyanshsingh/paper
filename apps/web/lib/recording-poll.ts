/** Polling rules for the recording page (`recording-status-client.tsx`). */

/**
 * The merge publishes the transcript first (status `ready`), then the title and AI summary
 * seconds to a minute later. Past this many seconds since the row's last update, stop waiting.
 */
export const SUMMARY_PENDING_WINDOW_SEC = 5 * 60;

export type RecordingPollRow = {
  status: string;
  summaryMarkdown?: string | null;
  aiSummaryMarkdown?: string | null;
  mergeError?: string | null;
  /** Unix seconds of the last row update. */
  updatedAt?: number | null;
};

export function isInFlightRecordingStatus(status: string): boolean {
  return status === 'processing' || status === 'uploading';
}

export function isTerminalRecordingStatus(status: string): boolean {
  return status === 'ready' || status === 'failed' || status === 'aborted';
}

/**
 * `ready`, but the AI summary has not arrived yet: no AI summary, no saved summary, no merge
 * error, and the row changed recently.
 */
export function isAiSummaryPending(row: RecordingPollRow, nowSec: number): boolean {
  if (row.status !== 'ready') return false;
  if (row.aiSummaryMarkdown?.trim() || row.summaryMarkdown?.trim() || row.mergeError?.trim()) return false;
  const updatedAt = row.updatedAt;
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return false;
  return nowSec - updatedAt < SUMMARY_PENDING_WINDOW_SEC;
}

/** `inFlight`: poll fast. `idle`: poll at the idle interval. `stop`: done polling. */
export type RecordingPollMode = 'inFlight' | 'idle' | 'stop';

export function recordingPollMode(row: RecordingPollRow, nowSec: number): RecordingPollMode {
  if (isInFlightRecordingStatus(row.status)) return 'inFlight';
  if (isAiSummaryPending(row, nowSec)) return 'idle';
  return isTerminalRecordingStatus(row.status) ? 'stop' : 'idle';
}
