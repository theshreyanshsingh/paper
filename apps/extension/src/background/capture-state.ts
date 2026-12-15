import type { RecordingMode } from '@paper/shared';
import { MAX_RECORDING_PARTICIPANT_EMAILS } from '@paper/shared';
import { PAPER_CAPTURE_ERROR, PAPER_CAPTURE_SIGNAL_KEY } from '../lib/messages';
import { getApiBaseUrl, getAppBaseUrl, getSession, getWorkspaceId } from '../lib/storage';
import { hasPendingWork } from '../lib/upload-queue';
import { isSupportedMeetingUrl, meetingCallKey, meetingSiteName, NOT_A_MEETING_TAB_MESSAGE } from '../lib/injectable-tab';

type ActiveRecording = { recordingId: string; recordingPageUrl: string; startedAt: number };
type OffscreenResponse =
  | { ok: true; finalized?: boolean; pendingParts?: number; discarded?: boolean }
  | { ok: false; error: string; code?: string }
  | undefined;

export const ALREADY_RECORDING_MESSAGE = 'Paper is already recording in another tab. Stop that recording first.';

/** Capture start failure carrying a machine-readable code for the panel (see `PAPER_CAPTURE_ERROR`). */
export function captureStartError(message: string, code?: string): Error & { code?: string } {
  return Object.assign(new Error(message), code ? { code } : {});
}

/** The `code` of an error made by `captureStartError`, if any. */
export function captureErrorCode(e: unknown): string | undefined {
  const code = e instanceof Error ? (e as Error & { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

/**
 * A non-2xx API body as a start error: the Worker's `{ error, code }` JSON (e.g. the Paper Cloud
 * `billing_required` message, which names the billing page) instead of raw JSON in the panel.
 */
function apiStartError(text: string, status: number): Error & { code?: string } {
  try {
    const j = JSON.parse(text) as { error?: unknown; code?: unknown } | null;
    if (j && typeof j.error === 'string' && j.error.trim()) {
      return captureStartError(j.error, typeof j.code === 'string' ? j.code : undefined);
    }
  } catch {
    /* not JSON */
  }
  return captureStartError(text || `Start recording failed (${status})`);
}

type OffscreenStatus =
  | {
      ok: true;
      recording: boolean;
      recordingId: string | null;
      startedAt: number | null;
      uploading: boolean;
      paused?: boolean;
      recordedMs?: number | null;
      moments?: number;
    }
  | undefined;

/** Live details of the running recording, from the last offscreen status (panel timer, badge). */
export type LiveRecordingInfo = { paused: boolean; recordedMs: number | null; moments: number; at: number };
let live: LiveRecordingInfo = { paused: false, recordedMs: null, moments: 0, at: 0 };

export function getLiveRecordingInfo(): LiveRecordingInfo {
  return live;
}

/**
 * The MV3 service worker is killed after ~30 s idle, wiping module state. Capture state is
 * mirrored in `chrome.storage.session` (survives SW restarts, cleared when the browser closes)
 * and reconciled against the offscreen recorder, which is the source of truth.
 */
const CAPTURE_STATE_KEY = 'paperCaptureState';
type PersistedCaptureState = {
  active: ActiveRecording;
  capturedSourceTabId: number | null;
  /** Hostname of the recorded tab when capture started (navigation auto-stop compares against it). */
  capturedSourceHost?: string | null;
};
export type MeetingCandidate = { id: number; title: string; url: string; score: number };

let state: 'idle' | 'capturing' = 'idle';
let active: ActiveRecording | null = null;
/**
 * Tab we anchored capture on (tab capture or desktop picker). Closing this tab while recording
 * finalizes uploads (same as explicit Stop). No raw transcript / browser-speech is collected.
 */
let capturedSourceTabId: number | null = null;
let capturedSourceHost: string | null = null;

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** Toolbar badge mirrors capture state (cleared on stop). */
export function refreshBadge(): void {
  const capturing = state === 'capturing';
  const paused = capturing && live.paused;
  void chrome.action.setBadgeText({ text: paused ? 'II' : capturing ? 'REC' : '' }).catch(() => undefined);
  // Idle, the global badge has no text; the color is for the per-tab REC? prompt (meeting started).
  void chrome.action
    .setBadgeBackgroundColor({ color: paused ? '#525252' : capturing ? '#b91c1c' : '#b45309' })
    .catch(() => undefined);
  void chrome.action
    .setTitle({
      title: paused
        ? 'Paper — recording paused'
        : capturing
          ? 'Paper — recording (click to stop)'
          : 'Paper — show / hide in page',
    })
    .catch(() => undefined);
}

async function persistState(): Promise<void> {
  refreshBadge();
  try {
    if (state === 'capturing' && active) {
      const v: PersistedCaptureState = { active, capturedSourceTabId, capturedSourceHost };
      await chrome.storage.session.set({ [CAPTURE_STATE_KEY]: v });
    } else {
      await chrome.storage.session.remove(CAPTURE_STATE_KEY);
    }
  } catch (e) {
    console.warn('paper bg: persist capture state failed', e);
  }
  await signalPanels();
}

/**
 * Open panels re-read the state when this key changes (they poll only every few seconds), so a
 * start, stop, pause or marked moment shows in every tab at once, shortcuts included.
 */
async function signalPanels(): Promise<void> {
  try {
    await chrome.storage.local.set({
      [PAPER_CAPTURE_SIGNAL_KEY]: { capturing: state === 'capturing', recordingId: active?.recordingId ?? null, at: Date.now() },
    });
  } catch (e) {
    console.warn('paper bg: capture signal write failed', e);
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
          capturedSourceHost = v.capturedSourceHost ?? null;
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
  const hasDoc = await chrome.offscreen.hasDocument().catch(() => false);
  const st = hasDoc ? await offscreenStatus() : undefined;
  if (st?.ok && st.recording && st.recordingId) {
    const wasPaused = live.paused;
    live = {
      paused: st.paused === true,
      recordedMs: typeof st.recordedMs === 'number' ? st.recordedMs : null,
      moments: st.moments ?? 0,
      at: Date.now(),
    };
    if (wasPaused !== live.paused) refreshBadge();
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
  live = { paused: false, recordedMs: null, moments: 0, at: Date.now() };
  if (state === 'capturing') {
    state = 'idle';
    active = null;
    capturedSourceTabId = null;
    capturedSourceHost = null;
    await persistState();
    if (!hasDoc) {
      // The offscreen recorder went away mid-recording (crash): recreate it so the parts it queued
      // are uploaded and the recording finalized now, not at the next service-worker restart.
      void resumePendingUploads().catch((e) => console.warn('paper bg: resume after offscreen loss failed', e));
    }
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

/** Hostname the recorded tab was on when capture started (null when unknown). */
export function getCapturedSourceHost(): string | null {
  return capturedSourceHost;
}

let creatingOffscreen: Promise<void> | null = null;

/** Idempotent: concurrent callers (resume after a crash, capture start) share one creation. */
async function ensureOffscreenDocument(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) {
    return;
  }
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: [chrome.offscreen.Reason.USER_MEDIA, chrome.offscreen.Reason.AUDIO_PLAYBACK],
        justification: 'Record desktop, tab, or window audio/video and upload to Paper.',
      })
      .finally(() => {
        creatingOffscreen = null;
      });
  }
  await creatingOffscreen;
}

function meetingScore(tab: chrome.tabs.Tab): number {
  const haystack = `${tab.url ?? ''} ${tab.title ?? ''}`.toLowerCase();
  let score = 0;
  if (/meet\.google\.com|teams\.(microsoft|live)\.com|teams\.cloud\.microsoft|zoom\.us|whereby\.com|around\.co|webex\.com/.test(haystack)) {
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

export type MeetingTabInfo = { id: number; title: string; site: string; inCall: boolean };

/**
 * Open Google Meet / Teams / Zoom tabs other than `excludeTabId`: tabs in a call first, then tabs
 * making sound. The panel on another site offers to switch to them.
 */
export async function listMeetingTabs(excludeTabId?: number): Promise<MeetingTabInfo[]> {
  const tabs = await chrome.tabs.query({ windowType: 'normal' });
  return tabs
    .filter((t): t is chrome.tabs.Tab & { id: number; url: string } => typeof t.id === 'number' && t.id !== excludeTabId && isSupportedMeetingUrl(t.url))
    .map((t) => {
      const site = meetingSiteName(t.url) ?? 'Meeting';
      return { id: t.id, title: t.title?.trim() || site, site, inCall: meetingCallKey(t.url) != null, audible: t.audible === true };
    })
    .sort((a, b) => Number(b.inCall) - Number(a.inCall) || Number(b.audible) - Number(a.audible))
    .slice(0, 3)
    .map(({ id, title, site, inCall }) => ({ id, title, site, inCall }));
}

/**
 * The tab to record: the tab the user picked, else the tab whose panel asked (the one the user is
 * looking at), else the active tab of the focused window.
 */
export async function resolveCaptureTab(
  requestedTabId: number | undefined,
  senderTabId: number | undefined
): Promise<chrome.tabs.Tab & { id: number }> {
  let tabId = requestedTabId ?? senderTabId;
  if (typeof tabId !== 'number') {
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    tabId = activeTab?.id;
  }
  if (typeof tabId !== 'number') {
    throw new Error('Could not find an active tab to record. Switch to the tab you want to record and try again.');
  }
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab || tab.id !== tabId) {
    throw new Error('The tab to record is gone. Switch to your meeting tab and try again.');
  }
  return tab as chrome.tabs.Tab & { id: number };
}

/**
 * A `tabCapture` stream id is single-use and expires a few seconds after it is issued; an id that
 * is never consumed also leaves the tab "with an active stream" until it navigates. So it is only
 * requested right before the offscreen recorder consumes it (see `startCaptureWithMode`).
 */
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

/** Set while a start is in progress, so two Record clicks (or two panels) cannot start two recordings. */
let startInFlight = false;

/** True while `startCaptureWithMode` runs (tests / state reporting). */
export function isCaptureStarting(): boolean {
  return startInFlight;
}

export async function startCaptureWithMode(
  mode: RecordingMode,
  tab: chrome.tabs.Tab & { id: number },
  includeMicrophone: boolean,
  displayTitle?: string,
  participantEmails?: string[]
): Promise<void> {
  // Checked and set before the first await: a second start while this one runs is refused.
  if (startInFlight) {
    throw captureStartError('Paper is already starting a recording.', PAPER_CAPTURE_ERROR.ALREADY_STARTING);
  }
  startInFlight = true;
  try {
    await startCaptureOnce(mode, tab, includeMicrophone, displayTitle, participantEmails);
  } finally {
    startInFlight = false;
  }
}

async function startCaptureOnce(
  mode: RecordingMode,
  tab: chrome.tabs.Tab & { id: number },
  includeMicrophone: boolean,
  displayTitle?: string,
  participantEmails?: string[]
): Promise<void> {
  // Never silently stop a recording running in another tab to start this one. The panel offers Stop instead.
  await syncCaptureStateWithOffscreen().catch(() => undefined);
  if (state === 'capturing') {
    throw captureStartError(ALREADY_RECORDING_MESSAGE, PAPER_CAPTURE_ERROR.ALREADY_RECORDING);
  }
  // The panel only offers Record on a call's tab; this also holds for any other caller.
  if (!isSupportedMeetingUrl(tab.url)) {
    throw captureStartError(NOT_A_MEETING_TAB_MESSAGE);
  }
  const pickedKind = 'tab' as const;
  console.log('paper bg: startCaptureWithMode begin', { mode, tabId: tab.id, targetTitle: tab.title });

  const session = await getSession();
  if (!session) {
    throw new Error('Sign in to Paper first.');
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
          sourceType: 'tab',
          title: (() => {
            const t = displayTitle?.trim() ?? '';
            return t.length > 0 ? t : null;
          })(),
          sourceTabTitle: tab.title?.trim() ?? null,
          sourceUrl: tab.url ?? null,
          ...(normalizedParticipants.length > 0 ? { participantEmails: normalizedParticipants } : {}),
        }),
      }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('paper bg: recordings/start fetch failed', message);
    throw new Error(`Could not reach the Paper API at ${apiBase}. (${message})`);
  }
  if (!startRes.ok) {
    const t = await startRes.text();
    console.error('paper bg: recordings/start non-2xx', startRes.status, t);
    throw apiStartError(t, startRes.status);
  }
  const started = (await startRes.json()) as {
    recordingId: string;
    recordingPageUrl: string;
  };
  if (!started.recordingId) {
    throw new Error('Invalid start response');
  }
  console.log('paper bg: recording row created', { recordingId: started.recordingId });
  let response: OffscreenResponse;
  try {
    await ensureOffscreenDocument();
    console.log('paper bg: offscreen document ready');
    // Requested only now, right before the recorder consumes it: the id expires seconds after it is
    // issued, and the server round trip and offscreen startup above can take longer than that.
    const streamId = await getTabStreamId(tab.id);
    response = (await chrome.runtime.sendMessage({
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
    })) as OffscreenResponse;
  } catch (error) {
    // No capture started: the server row would otherwise sit in "recording" forever.
    await abortRecording(apiBase, session.accessToken, workspaceId, started.recordingId);
    throw error;
  }
  console.log('paper bg: offscreen start response', response);
  if (!response?.ok) {
    await abortRecording(apiBase, session.accessToken, workspaceId, started.recordingId);
    throw captureStartError(
      response?.error ?? 'Offscreen failed to start recording',
      response && !response.ok ? response.code : undefined
    );
  }
  capturedSourceTabId = tab.id;
  capturedSourceHost = hostOf(tab.url);
  active = {
    recordingId: started.recordingId,
    recordingPageUrl: started.recordingPageUrl,
    startedAt: Date.now(),
  };
  state = 'capturing';
  await persistState();
}

export type StopOutcome = { finalized: boolean; pendingParts: number; discarded?: boolean };

let stopInFlight: Promise<StopOutcome> | null = null;

/**
 * Stop the current recording. Concurrent callers (popup Stop, tab closed / navigated, offscreen
 * "ended" notice) share one stop, so the recording page opens once.
 */
export function stopCapture(): Promise<StopOutcome> {
  if (!stopInFlight) {
    stopInFlight = stopCaptureOnce().finally(() => {
      stopInFlight = null;
    });
  }
  return stopInFlight;
}

/**
 * The offscreen recorder finished (on its own or because we stopped it). Finish our side: idle
 * state, badge, recording page. A recording discarded because the server deleted it just goes idle.
 */
export async function onOffscreenRecordingEnded(recordingId: string, discarded: boolean): Promise<void> {
  await restoreCaptureState();
  if (state !== 'capturing' || active?.recordingId !== recordingId) {
    return;
  }
  if (discarded) {
    await syncCaptureStateWithOffscreen();
    return;
  }
  await stopCapture();
}

async function stopCaptureOnce(): Promise<StopOutcome> {
  await restoreCaptureState();
  const hasOffscreen = await chrome.offscreen.hasDocument().catch(() => false);
  // Even if our state says idle (lost on SW restart), the offscreen recorder may still be running:
  // always forward Stop when the document exists.
  if (state === 'idle' && !hasOffscreen) {
    return { finalized: true, pendingParts: 0 };
  }
  // A Stop can take a while (it waits for the last parts to upload). If a new recording starts in
  // the meantime, this stop must not reset the new recording's state when it finishes.
  const stoppingRecordingId = active?.recordingId ?? null;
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
        outcome = {
          finalized: response.finalized !== false,
          pendingParts: response.pendingParts ?? 0,
          ...(response.discarded ? { discarded: true } : {}),
        };
      }
    }
  } catch (e) {
    errMsg = e instanceof Error ? e.message : String(e);
  } finally {
    const newerRecordingStarted = active != null && active.recordingId !== stoppingRecordingId;
    if (!newerRecordingStarted) {
      state = 'idle';
      active = null;
      capturedSourceTabId = null;
      capturedSourceHost = null;
      await persistState();
    }
  }
  if (recordingPageUrl && wasCapturing && !outcome.discarded) {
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

type OffscreenReply<T> = ({ ok: true } & T) | { ok: false; error: string } | undefined;

/** Pause or resume the running recording. */
export async function setCapturePaused(
  pause: boolean
): Promise<{ ok: true; paused: boolean; recordedMs: number } | { ok: false; error: string }> {
  await syncCaptureStateWithOffscreen().catch(() => undefined);
  if (state !== 'capturing') {
    return { ok: false, error: 'Paper is not recording.' };
  }
  let r: OffscreenReply<{ paused: boolean; recordedMs: number }>;
  try {
    r = (await chrome.runtime.sendMessage({ target: 'paper-offscreen', type: 'PAPER_OFFSCREEN_SET_PAUSED', paused: pause })) as typeof r;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (!r) return { ok: false, error: 'No response from the recorder.' };
  if (r.ok) {
    live = { ...live, paused: r.paused, recordedMs: r.recordedMs, at: Date.now() };
    refreshBadge();
    await signalPanels();
  }
  return r;
}

/** Mark the current moment of the running recording. */
export async function markCaptureMoment(): Promise<{ ok: true; offsetMs: number; count: number } | { ok: false; error: string }> {
  await syncCaptureStateWithOffscreen().catch(() => undefined);
  if (state !== 'capturing') {
    return { ok: false, error: 'Paper is not recording.' };
  }
  let r: OffscreenReply<{ offsetMs: number; count: number }>;
  try {
    r = (await chrome.runtime.sendMessage({ target: 'paper-offscreen', type: 'PAPER_OFFSCREEN_MARK_MOMENT' })) as typeof r;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (!r) return { ok: false, error: 'No response from the recorder.' };
  if (r.ok) {
    live = { ...live, moments: r.count };
    await signalPanels();
  }
  return r;
}

export function stopCaptureSync(): void {
  void stopCapture();
}
