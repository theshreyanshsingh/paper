export type RecordingListItem = {
  id: string;
  title: string | null;
  sourceTabTitle: string | null;
  sourceUrl: string | null;
  status: string;
  captureMode: string;
  expectedParts: number | null;
  uploadedParts: number;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
  transcriptSegmentCount: number;
};

export type RecordingLookup = Omit<RecordingListItem, 'transcriptSegmentCount'> & {
  r2Prefix: string | null;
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
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Worker request failed (${res.status})${text ? `: ${text}` : ''}`);
  }
  return (await res.json()) as T;
}

export async function listWorkspaceRecordings(input: {
  webUserId: string;
  workspaceId: string;
  limit?: number;
}): Promise<RecordingListItem[]> {
  const data = await postInternal<{ recordings: RecordingListItem[] }>('/v1/internal/recording/list', input);
  return data.recordings;
}

export async function lookupWorkspaceRecording(input: {
  webUserId: string;
  workspaceId: string;
  recordingId: string;
}): Promise<RecordingLookup> {
  return postInternal<RecordingLookup>('/v1/internal/recording/lookup', input);
}
