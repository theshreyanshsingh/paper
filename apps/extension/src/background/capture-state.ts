import type { RecordingMode } from '@paper/shared';
import { chooseDesktopStreamId } from '../lib/desktop-pick';
import { getApiBaseUrl, getSession, getWorkspaceId } from '../lib/storage';

type ActiveRecording = { recordingId: string; recordingPageUrl: string; startedAt: number };
type OffscreenResponse = { ok: true } | { ok: false; error: string };
export type MeetingCandidate = { id: number; title: string; url: string; score: number };
type CaptureSource =
  | { kind: 'tab'; tabId: number; title?: string; url?: string }
  | { kind: 'desktop' };

let state: 'idle' | 'capturing' = 'idle';
let active: ActiveRecording | null = null;

export function getCaptureState(): 'idle' | 'capturing' {
  return state;
}

export function getActiveRecording(): ActiveRecording | null {
  return active;
}

async function ensureOffscreenDocument(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) {
    return;
  }
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: 'Record desktop, tab, or window audio/video and upload to Paper.',
  });
}

function meetingScore(tab: chrome.tabs.Tab): number {
  const haystack = `${tab.url ?? ''} ${tab.title ?? ''}`.toLowerCase();
  let score = 0;
  if (/meet\.google\.com|teams\.(microsoft|live)\.com|zoom\.us|whereby\.com|around\.co|webex\.com/.test(haystack)) {
    score += 100;
  }
  if (/\b(meet|meeting|zoom|teams|webex|call|standup|sync)\b/.test(haystack)) {
    score += 20;
  }
  if (tab.active) {
    score += 5;
  }
  return score;
}

export async function listMeetingCandidates(): Promise<MeetingCandidate[]> {
  const tabs = await chrome.tabs.query({ windowType: 'normal' });
  return tabs
    .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === 'number' && !!t.url?.startsWith('http'))
    .map((t) => ({
      id: t.id,
      title: t.title?.trim() || t.url || `Tab ${t.id}`,
      url: t.url ?? '',
      score: meetingScore(t),
    }))
    .filter((t) => t.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

function getTabStreamId(tabId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (streamId) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!streamId) {
        reject(new Error('tabCapture: empty stream id'));
        return;
      }
      resolve(streamId);
    });
  });
}

async function abortRecording(apiBase: string, accessToken: string, workspaceId: string, recordingId: string): Promise<void> {
  await fetch(`${apiBase}/v1/workspaces/${encodeURIComponent(workspaceId)}/recordings/${encodeURIComponent(recordingId)}/abort`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => undefined);
}

export async function startCaptureWithMode(
  mode: RecordingMode,
  source?: CaptureSource,
  targetTabId?: number
): Promise<void> {
  if (state === 'capturing') {
    await stopCapture();
  }
  const session = await getSession();
  if (!session) {
    throw new Error('Sign in with “Sign in in browser” first.');
  }
  const apiBase = (await getApiBaseUrl()).replace(/\/$/, '');
  const workspaceId = session.workspaceId?.trim() || (await getWorkspaceId());
  const picked =
    source?.kind === 'tab'
      ? {
          kind: 'tab' as const,
          tabId: source.tabId,
          ...(await chrome.tabs.get(source.tabId).catch(() => ({} as chrome.tabs.Tab))),
        }
      : { kind: 'desktop' as const };
  const streamId =
    picked.kind === 'tab'
      ? await getTabStreamId(picked.tabId)
      : await chooseDesktopStreamId(
          ['tab', 'screen', 'window', 'audio'],
          typeof targetTabId === 'number' ? await chrome.tabs.get(targetTabId).catch(() => undefined) : undefined
        );
  const startRes = await fetch(
    `${apiBase}/v1/workspaces/${encodeURIComponent(workspaceId)}/recordings/start`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.accessToken}`,
      },
      body: JSON.stringify({
        captureMode: mode === 'video' ? 'video' : 'audio',
        sourceType: picked.kind === 'tab' ? 'tab' : 'screen',
        title: picked.kind === 'tab' ? picked.title ?? 'Meeting capture' : 'Extension capture',
        sourceTabTitle: picked.kind === 'tab' ? picked.title ?? null : null,
        sourceUrl: picked.kind === 'tab' ? picked.url ?? null : null,
      }),
    }
  );
  if (!startRes.ok) {
    const t = await startRes.text();
    throw new Error(t || `Start recording failed (${startRes.status})`);
  }
  const started = (await startRes.json()) as {
    recordingId: string;
    recordingPageUrl: string;
  };
  if (!started.recordingId) {
    throw new Error('Invalid start response');
  }
  await ensureOffscreenDocument();
  const response = (await chrome.runtime.sendMessage({
    target: 'paper-offscreen',
    type: 'PAPER_OFFSCREEN_START_RECORDING',
    streamId,
    sourceKind: picked.kind,
    mode,
    apiBase,
    accessToken: session.accessToken,
    workspaceId,
    recordingId: started.recordingId,
  })) as OffscreenResponse | undefined;
  if (!response?.ok) {
    await abortRecording(apiBase, session.accessToken, workspaceId, started.recordingId);
    throw new Error(response?.error ?? 'Offscreen failed to start recording');
  }
  active = {
    recordingId: started.recordingId,
    recordingPageUrl: started.recordingPageUrl,
    startedAt: Date.now(),
  };
  state = 'capturing';
}

export async function stopCapture(): Promise<void> {
  if (state === 'idle') {
    return;
  }
  const recordingPageUrl = active?.recordingPageUrl;
  if (recordingPageUrl) {
    void chrome.tabs.create({ url: recordingPageUrl });
  }
  try {
    await chrome.runtime.sendMessage({ target: 'paper-offscreen', type: 'PAPER_OFFSCREEN_STOP_RECORDING' });
  } finally {
    state = 'idle';
    active = null;
  }
}

export function stopCaptureSync(): void {
  void stopCapture();
}
