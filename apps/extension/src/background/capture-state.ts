import type { RecordingMode } from '@paper/shared';
import { MAX_RECORDING_PARTICIPANT_EMAILS } from '@paper/shared';
import { getApiBaseUrl, getAppBaseUrl, getSession, getWorkspaceId } from '../lib/storage';
import { hasPendingWork } from '../lib/upload-queue';

type ActiveRecording = { recordingId: string; recordingPageUrl: string; startedAt: number };
type OffscreenResponse =
  | { ok: true; finalized?: boolean; pendingParts?: number }
  | { ok: false; error: string }
  | undefined;
type OffscreenStatus =
  | { ok: true; recording: boolean; recordingId: string | null; startedAt: number | null; uploading: boolean }
  | undefined;

/**
 * The MV3 service worker is killed after ~30 s idle, wiping module state. Capture state is
 * mirrored in `chrome.storage.session` (survives SW restarts, cleared when the browser closes)
 * and reconciled against the offscreen recorder, which is the source of truth.
 */
const CAPTURE_STATE_KEY = 'paperCaptureState';
type PersistedCaptureState = { active: ActiveRecording; capturedSourceTabId: number | null };
export type MeetingCandidate = { id: number; title: string; url: string; score: number };

let state: 'idle' | 'capturing' = 'idle';
let active: ActiveRecording | null = null;
/**
 * Tab we anchored capture on (tab capture or desktop picker). Closing this tab while recording
 * finalizes uploads (same as explicit Stop). No raw transcript / browser-speech is collected.
 */
let capturedSourceTabId: number | null = null;

async function persistState(): Promise<void> {
  try {
    if (state === 'capturing' && active) {
      const v: PersistedCaptureState = { active, capturedSourceTabId };
      await chrome.storage.session.set({ [CAPTURE_STATE_KEY]: v });
    } else {
      await chrome.storage.session.remove(CAPTURE_STATE_KEY);
    }
  } catch (e) {
    console.warn('paper bg: persist capture state failed', e);
  }
}

let restored: Promise<void> | null = null;
/** Restore capture state after a service-worker restart. Safe to call repeatedly. */
export function restoreCaptureState(): Promise<void> {
  if (!restored) {
    restored = (async () => {
      try {
        const raw = await chrome.storage.session.get(CAPTURE_STATE_KEY);
        const v = raw[CAPTURE_STATE_KEY] as PersistedCaptureState | undefined;
        if (v?.active?.recordingId && state === 'idle') {
          active = v.active;
          capturedSourceTabId = v.capturedSourceTabId ?? null;
          state = 'capturing';
        }
      } catch (e) {
        console.warn('paper bg: restore capture state failed', e);
      }
    })();
  }
  return restored;
}

async function offscreenStatus(): Promise<OffscreenStatus> {
  if (!(await chrome.offscreen.hasDocument().catch(() => false))) {
    return undefined;
  }
  try {
    return (await chrome.runtime.sendMessage({ target: 'paper-offscreen', type: 'PAPER_OFFSCREEN_STATUS' })) as OffscreenStatus;
  } catch {
    return undefined;
  }
}

/**
 * Reconcile our view with the offscreen recorder: if it is still recording (e.g. after a service
 * worker restart lost `state`), report capturing; if it stopped (track ended, tab closed), go idle.
 */
export async function syncCaptureStateWithOffscreen(): Promise<void> {
  await restoreCaptureState();
  const st = await offscreenStatus();
  if (st?.ok && st.recording && st.recordingId) {
    if (state !== 'capturing' || active?.recordingId !== st.recordingId) {
      state = 'capturing';
      active = {
        recordingId: st.recordingId,
        recordingPageUrl: active?.recordingId === st.recordingId ? active.recordingPageUrl : '',
        startedAt: st.startedAt ?? Date.now(),
      };
      await persistState();
    }
    return;
  }
  if (state === 'capturing') {
    state = 'idle';
    active = null;
    capturedSourceTabId = null;
    await persistState();
  }
}

/** Make sure queued uploads from a crash / browser restart get resumed. */
export async function resumePendingUploads(): Promise<void> {
  if (!(await hasPendingWork())) {
    return;
  }
  await ensureOffscreenDocument();
  try {
    await chrome.runtime.sendMessage({ target: 'paper-offscreen', type: 'PAPER_OFFSCREEN_RESUME_UPLOADS' });
  } catch (e) {
    console.warn('paper bg: resume uploads message failed', e);
  }
}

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
    reasons: [chrome.offscreen.Reason.USER_MEDIA, chrome.offscreen.Reason.AUDIO_PLAYBACK],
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
  capturedSourceTabId = typeof pickedTabInfo?.id === 'number' ? pickedTabInfo.id : null;
  active = {
    recordingId: started.recordingId,
    recordingPageUrl: started.recordingPageUrl,
    startedAt: Date.now(),
  };
  state = 'capturing';
  await persistState();
}

export type StopOutcome = { finalized: boolean; pendingParts: number };

export async function stopCapture(): Promise<StopOutcome> {
  await restoreCaptureState();
  const hasOffscreen = await chrome.offscreen.hasDocument().catch(() => false);
  // Even if our state says idle (lost on SW restart), the offscreen recorder may still be running:
  // always forward Stop when the document exists.
  if (state === 'idle' && !hasOffscreen) {
    return { finalized: true, pendingParts: 0 };
  }
  let recordingPageUrl = active?.recordingPageUrl;
  if (!recordingPageUrl && active?.recordingId) {
    recordingPageUrl = await recordingPageUrlFor(active.recordingId);
  }
  const wasCapturing = state === 'capturing';

  let errMsg: string | undefined;
  let outcome: StopOutcome = { finalized: true, pendingParts: 0 };
  try {
    if (hasOffscreen) {
      const response = (await chrome.runtime.sendMessage({
        target: 'paper-offscreen',
        type: 'PAPER_OFFSCREEN_STOP_RECORDING',
      })) as OffscreenResponse;
      if (response == null) {
        errMsg = 'No response from the recording process (is the extension context still open?)';
      } else if (response.ok === false) {
        errMsg = response.error?.trim() || 'Recording did not finish uploading to storage';
      } else {
        outcome = { finalized: response.finalized !== false, pendingParts: response.pendingParts ?? 0 };
      }
    }
  } catch (e) {
    errMsg = e instanceof Error ? e.message : String(e);
  } finally {
    state = 'idle';
    active = null;
    capturedSourceTabId = null;
    await persistState();
  }
  if (recordingPageUrl && wasCapturing) {
    void chrome.tabs.create({ url: recordingPageUrl });
  }
  if (errMsg) {
    throw new Error(errMsg);
  }
  return outcome;
}

async function recordingPageUrlFor(recordingId: string): Promise<string | undefined> {
  try {
    const session = await getSession();
    if (!session) return undefined;
    const app = (await getAppBaseUrl()).replace(/\/$/, '');
    return `${app}/w/${encodeURIComponent(session.workspaceId)}/recordings/${encodeURIComponent(recordingId)}`;
  } catch {
    return undefined;
  }
}

export function stopCaptureSync(): void {
  void stopCapture();
}
