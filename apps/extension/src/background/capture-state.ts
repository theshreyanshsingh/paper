import type { RecordingMode } from '@paper/shared';
import { MAX_RECORDING_PARTICIPANT_EMAILS } from '@paper/shared';
import { chooseDesktopStreamId } from '../lib/desktop-pick';
import { getApiBaseUrl, getSession, getWorkspaceId } from '../lib/storage';

type ActiveRecording = { recordingId: string; recordingPageUrl: string; startedAt: number };
type OffscreenResponse = { ok: true } | { ok: false; error: string } | undefined;
export type MeetingCandidate = { id: number; title: string; url: string; score: number };
type CaptureSource =
  | { kind: 'tab'; tabId: number; title?: string; url?: string }
  | { kind: 'desktop' };

let state: 'idle' | 'capturing' = 'idle';
let active: ActiveRecording | null = null;
/** Set only for `pickedKind: 'tab'` — closing this tab should stop the recording and finalize. */
let capturedSourceTabId: number | null = null;

export function getCaptureState(): 'idle' | 'capturing' {
  return state;
}

export function getActiveRecording(): ActiveRecording | null {
  return active;
}

export function getCapturedSourceTabId(): number | null {
  return capturedSourceTabId;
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

export function getTabStreamId(tabId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (streamId) => {
      if (chrome.runtime.lastError) {
        const message = chrome.runtime.lastError.message ?? 'tabCapture failed';
        console.error('paper: tabCapture.getMediaStreamId failed', { tabId, message });
        reject(new Error(`tabCapture: ${message}`));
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
  preObtained: { streamId: string; pickedKind: 'tab' | 'desktop'; pickedTabInfo?: chrome.tabs.Tab },
  includeMicrophone: boolean,
  displayTitle?: string,
  participantEmails?: string[]
): Promise<void> {
  if (state === 'capturing') {
    await stopCapture();
  }
  const { streamId, pickedKind, pickedTabInfo } = preObtained;
  console.log('paper bg: startCaptureWithMode begin', {
    mode,
    pickedKind,
    targetTitle: pickedTabInfo?.title,
  });

  const session = await getSession();
  if (!session) {
    throw new Error('Sign in with “Sign in in browser” first.');
  }
  const apiBase = (await getApiBaseUrl()).replace(/\/$/, '');
  const workspaceId = session.workspaceId?.trim() || (await getWorkspaceId());
  const normalizedParticipants: string[] = [];
  if (Array.isArray(participantEmails)) {
    const seen = new Set<string>();
    for (const raw of participantEmails) {
      if (typeof raw !== 'string') continue;
      const t = raw.trim().toLowerCase();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      normalizedParticipants.push(t);
      if (normalizedParticipants.length >= MAX_RECORDING_PARTICIPANT_EMAILS) break;
    }
  }

  console.log('paper bg: session+config ready', { apiBase, workspaceId, hasToken: Boolean(session.accessToken) });
  let startRes: Response;
  try {
    startRes = await fetch(
      `${apiBase}/v1/workspaces/${encodeURIComponent(workspaceId)}/recordings/start`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({
          captureMode: mode === 'video' ? 'video' : 'audio',
          sourceType: pickedKind === 'tab' ? 'tab' : 'screen',
          title: (() => {
            const t = displayTitle?.trim() ?? '';
            return t.length > 0 ? t : null;
          })(),
          sourceTabTitle: pickedTabInfo?.title?.trim() ?? null,
          sourceUrl: pickedTabInfo?.url ?? null,
          ...(normalizedParticipants.length > 0 ? { participantEmails: normalizedParticipants } : {}),
        }),
      }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('paper bg: recordings/start fetch failed', message);
    throw new Error(`Could not reach the Paper API at ${apiBase}. Is the worker running? (${message})`);
  }
  if (!startRes.ok) {
    const t = await startRes.text();
    console.error('paper bg: recordings/start non-2xx', startRes.status, t);
    throw new Error(t || `Start recording failed (${startRes.status})`);
  }
  const started = (await startRes.json()) as {
    recordingId: string;
    recordingPageUrl: string;
  };
  if (!started.recordingId) {
    throw new Error('Invalid start response');
  }
  console.log('paper bg: recording row created', { recordingId: started.recordingId });
  await ensureOffscreenDocument();
  console.log('paper bg: offscreen document ready');
  const response = (await chrome.runtime.sendMessage({
    target: 'paper-offscreen',
    type: 'PAPER_OFFSCREEN_START_RECORDING',
    streamId,
    sourceKind: pickedKind,
    mode,
    includeMicrophone,
    apiBase,
    accessToken: session.accessToken,
    workspaceId,
    recordingId: started.recordingId,
  })) as OffscreenResponse | undefined;
  console.log('paper bg: offscreen start response', response);
  if (!response?.ok) {
    await abortRecording(apiBase, session.accessToken, workspaceId, started.recordingId);
    throw new Error(response?.error ?? 'Offscreen failed to start recording');
  }
  capturedSourceTabId =
    pickedKind === 'tab' && typeof pickedTabInfo?.id === 'number' ? pickedTabInfo.id : null;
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
  let errMsg: string | undefined;
  try {
    const response = (await chrome.runtime.sendMessage({
      target: 'paper-offscreen',
      type: 'PAPER_OFFSCREEN_STOP_RECORDING',
    })) as OffscreenResponse;
    if (response == null) {
      errMsg = 'No response from the recording process (is the extension context still open?)';
    } else if (response.ok === false) {
      errMsg = response.error?.trim() || 'Recording did not finish uploading to storage';
    }
  } catch (e) {
    errMsg = e instanceof Error ? e.message : String(e);
  } finally {
    state = 'idle';
    active = null;
    capturedSourceTabId = null;
  }
  if (recordingPageUrl) {
    void chrome.tabs.create({ url: recordingPageUrl });
  }
  if (errMsg) {
    throw new Error(errMsg);
  }
}

export function stopCaptureSync(): void {
  void stopCapture();
}
