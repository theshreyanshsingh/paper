export type RecordingListItem = {
  id: string;
  /** Recording’s workspace (set by list API); use for URLs when it differs from the current shell workspace. */
  workspaceId?: string;
  title: string | null;
  sourceTabTitle: string | null;
  sourceUrl: string | null;
  status: string;
  captureMode: string;
  expectedParts: number | null;
  uploadedParts: number;
  startedAt: number | null;
  endedAt: number | null;
  /** Wall-clock length in seconds (endedAt − startedAt) when both are set. */
  durationSec: number | null;
  createdAt: number;
  /** R2 object key for merged full `full.webm` (worker concat); null until merge finishes. */
  mergedR2Key: string | null;
  /** Unix seconds when merged object was written. */
  mergedAt: number | null;
  transcriptSegmentCount: number;
  /** Last STT segment end time (ms); speech length for duration labels when present. */
  transcriptEndMs: number | null;
  /** Distinct non-empty `speaker_label` values from transcript segments (for filters). */
  speakerLabels: string[];
  /** Workspace member who captured the recording (`scope: 'shared'` lists). */
  recordedByName: string | null;
  recordedByEmail: string | null;
};

export type RecordingListCursor = {
  /** Matches worker sort key `COALESCE(started_at, created_at)` (unix seconds). */
  sortTs: number;
  id: string;
};

export type RecordingLookup = Omit<
  RecordingListItem,
  'transcriptSegmentCount' | 'transcriptEndMs' | 'speakerLabels' | 'recordedByName' | 'recordedByEmail'
> & {
  r2Prefix: string | null;
  /** False when the viewer is a workspace member but not the recorder (read-only). */
  canMutateRecording: boolean;
  /**
   * False when the recording was shared with the viewer from a workspace they aren't a member of
   * (Ask Paper then asks about it from the viewer's own workspace). Absent from older Workers.
   */
  viewerIsWorkspaceMember?: boolean;
  recordedByName: string | null;
  recordedByEmail: string | null;
  /** Set when merge failed in the worker (ops/debug). */
  mergeError?: string | null;
  /** Unix seconds of the last server-side change (stuck-processing detection). */
  updatedAt?: number | null;
  /** User-edited summary (markdown); when null, UI uses AI or transcript-derived text. */
  summaryMarkdown?: string | null;
  /** Jobs: full STT as raw markdown. */
  transcriptMarkdown?: string | null;
  /** Jobs: Fireflies-style meeting notes (raw markdown). */
  aiSummaryMarkdown?: string | null;
  /** Participant emails captured at recording start (extension). */
  participantEmails?: string[];
  /**
   * Google Calendar event matched when the recording started (title and invitees, display only).
   * Only for the recorder and workspace members; absent from older Workers.
   */
  calendarEvent?: RecordingCalendarEvent | null;
  /** Preferred UI locale id for this recording (D1 `recordings.ui_language_id`). */
  uiLanguageId?: string;
  /** Locales with a saved translated snapshot (`recording_language_variants`). */
  availableTranslationLocales?: string[];
  /** Moments marked while recording (extension 1.2.0+): position on the transcript timeline. */
  moments?: Array<{ id: string; offsetMs: number; label: string | null }>;
  transcriptSegments: Array<{
    id: string;
    sequence: number;
    startMs: number;
    endMs: number;
    text: string;
    speakerLabel: string | null;
    sttModel?: string | null;
    createdAt?: number;
  }>;
};

import type { RecordingCalendarEvent } from '@paper/shared';
import { WORKER_FETCH_TIMEOUT_MS } from '@/lib/worker-error-response';

function workerBase(): string {
  return (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
}

function internalSecret(): string {
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) {
    throw new Error('PAPER_INTERNAL_SECRET is not set');
  }
  return internal;
}

async function postInternal<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${workerBase()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': internalSecret() },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(WORKER_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Worker request failed (${res.status})${text ? `: ${text}` : ''}`);
  }
  return (await res.json()) as T;
}

export async function listWorkspaceRecordingsPage(input: {
  webUserId: string;
  workspaceId: string;
  limit?: number;
  scope?: 'mine' | 'shared';
  cursor?: RecordingListCursor | null;
  search?: string;
}): Promise<{
  recordings: RecordingListItem[];
  nextCursor: RecordingListCursor | null;
  /**
   * Total recordings in this scope on the server (respects `search`, ignores pagination).
   * Drives the "N Recordings" header label so it doesn't grow as the user scrolls.
   */
  totalCount: number;
}> {
  const search = input.search?.trim();
  const data = await postInternal<{
    recordings: RecordingListItem[];
    nextCursor: RecordingListCursor | null;
    totalCount?: number;
  }>(
    '/v1/internal/recording/list',
    {
      webUserId: input.webUserId,
      workspaceId: input.workspaceId,
      limit: input.limit,
      scope: input.scope,
      cursorSortTs: input.cursor?.sortTs,
      cursorId: input.cursor?.id,
      ...(search ? { search } : {}),
    }
  );
  return {
    recordings: data.recordings,
    nextCursor: data.nextCursor ?? null,
    totalCount: Math.max(
      0,
      typeof data.totalCount === 'number' && Number.isFinite(data.totalCount)
        ? Math.floor(data.totalCount)
        : data.recordings.length
    ),
  };
}

export async function listWorkspaceRecordings(input: {
  webUserId: string;
  workspaceId: string;
  limit?: number;
  scope?: 'mine' | 'shared';
}): Promise<RecordingListItem[]> {
  const { recordings } = await listWorkspaceRecordingsPage({
    ...input,
    cursor: undefined,
    search: undefined,
  });
  return recordings;
}

export async function lookupWorkspaceRecording(input: {
  webUserId: string;
  workspaceId: string;
  recordingId: string;
}): Promise<RecordingLookup> {
  return postInternal<RecordingLookup>('/v1/internal/recording/lookup', input);
}

export async function updateWorkspaceRecordingSummary(input: {
  webUserId: string;
  workspaceId: string;
  recordingId: string;
  summaryMarkdown: string;
}): Promise<{ ok: boolean }> {
  return postInternal<{ ok: boolean }>('/v1/internal/recording/update-summary', input);
}

export async function updateWorkspaceRecordingTitle(input: {
  webUserId: string;
  workspaceId: string;
  recordingId: string;
  title: string;
}): Promise<{ ok: boolean }> {
  return postInternal<{ ok: boolean }>('/v1/internal/recording/update-title', input);
}

export async function deleteWorkspaceRecordings(input: {
  webUserId: string;
  workspaceId: string;
  recordingIds: string[];
}): Promise<{ ok: boolean }> {
  return postInternal<{ ok: boolean }>('/v1/internal/recording/delete', input);
}

export async function shareWorkspaceRecordingWithMembers(input: {
  webUserId: string;
  workspaceId: string;
  recordingId: string;
  /** NextAuth user ids and/or D1 user ids (team snapshot `member.userId`). */
  sharedWithUserIds: string[];
}): Promise<{ ok: boolean }> {
  return postInternal<{ ok: boolean }>('/v1/internal/recording/share', input);
}

export type RecordingShareRecipient = {
  /** D1 user id (matches `WorkspaceTeamMember.userId`). */
  userId: string;
  email: string;
  name: string | null;
};

export async function listRecordingShareRecipients(input: {
  webUserId: string;
  workspaceId: string;
  recordingId: string;
}): Promise<RecordingShareRecipient[]> {
  const data = await postInternal<{ sharedWith: RecordingShareRecipient[] }>(
    '/v1/internal/recording/list-shares',
    input
  );
  return data.sharedWith;
}
