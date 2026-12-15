import {
  MAX_RECORDING_PARTICIPANT_EMAILS,
  normalizeParticipantEmail,
  PAPER_EXT_MIC_PRIMER_KEY,
  PAPER_SESSION_KEY,
  recordingModeSchema,
  type RecordingMode,
} from '@paper/shared';
import { PAPER_CAPTURE_ERROR, PAPER_CAPTURE_SIGNAL_KEY, PAPER_MESSAGE } from '../../src/lib/messages';
import { PAPER_INPAGE_HOST_ID, PAPER_EXT_ROOT_ID } from '../../src/lib/inpage-ids';
import { DOCK_RING_PATH, STOP_RING_PATH, doodleSvg } from '../../src/lib/doodles';
import { DOCK_SIZE_PX, PANEL_WIDTH, setHostStyles } from '../../src/lib/host-style';
import { singleFlight } from '../../src/lib/single-flight';
import { isSupportedMeetingUrl } from '../../src/lib/injectable-tab';
import {
  getExtMicPrimer,
  getIncludeMicrophone,
  getPanelPrefs,
  PAPER_ASK_TO_RECORD_KEY,
  refreshParticipantEmailsEnabled,
  setIncludeMicrophone,
  setRecordingMode,
  setWorkspaceId,
  type PanelPrefs,
} from '../../src/lib/storage';

const PAPER_MIC_EMBED_H = 'paper-mic-embed-h' as const;
if (typeof window !== 'undefined') {
  window.addEventListener('message', (ev: MessageEvent) => {
    const d = ev.data;
    if (!d || d.type !== PAPER_MIC_EMBED_H || typeof d.h !== 'number') {
      return;
    }
    const el =
      document.getElementById(PAPER_EXT_ROOT_ID) ??
      document.getElementById(PAPER_INPAGE_HOST_ID)?.shadowRoot?.getElementById(PAPER_EXT_ROOT_ID);
    if (el == null) {
      return;
    }
    const frame = el.querySelector<HTMLIFrameElement>('#paperMicPrimerFrame');
    if (frame == null || ev.source !== frame.contentWindow) {
      return;
    }
    const h = Math.min(240, Math.max(32, Math.ceil(d.h)));
    frame.style.height = `${h}px`;
  });
}

function micGrantEmbedUrl(): string {
  return chrome.runtime.getURL('app/mic-grant/embed.html');
}

function getRoot(): HTMLElement {
  const el =
    document.getElementById(PAPER_EXT_ROOT_ID) ??
    document.getElementById(PAPER_INPAGE_HOST_ID)?.shadowRoot?.getElementById(PAPER_EXT_ROOT_ID);
  if (el == null) throw new Error(`#${PAPER_EXT_ROOT_ID} missing`);
  return el;
}

function el(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

/** While recording: re-reads the state from the worker (start/stop/pause also arrive as a storage signal). */
let capturePoll: ReturnType<typeof setInterval> | undefined;
/** While recording: moves the timer on between state reads, so it counts smoothly. */
let captureTick: ReturnType<typeof setInterval> | undefined;
const CAPTURE_POLL_MS = 3_000;
const TIMER_TICK_MS = 250;

/** Fired after a stop (delayed return to the idle view) or cleared when the view is re-applied. */
let captureFlowTimer: ReturnType<typeof setTimeout> | undefined;

/** Set by the mounted view: re-sync with the worker when capture starts or stops in any tab. */
let onCaptureSignal: (() => void) | undefined;

/** Set by the mounted view: the microphone was just allowed (drop the prompt, keep what was typed). */
let onMicPrimed: (() => void) | undefined;

/** Set by the mounted view: this tab is in front again (open meeting tabs may have changed). */
let onTabVisible: (() => void) | undefined;

/** Only the latest `render()` may draw: an older one that finished late would show stale data. */
let renderSeq = 0;

/** Status for the next `renderReady` (survives the re-render a storage change triggers). */
let pendingStatus: { kind: 'info' | 'error'; message: string } | undefined;

const MIC_DENIED_MESSAGE =
  'Chrome blocked the microphone for Paper. Use “Enable microphone” below and allow it, or choose “Tab sound only”.';

function clearCapturePoll(): void {
  if (capturePoll) {
    clearInterval(capturePoll);
    capturePoll = undefined;
  }
  if (captureTick) {
    clearInterval(captureTick);
    captureTick = undefined;
  }
}

function clearCaptureFlowTimer(): void {
  if (captureFlowTimer) {
    clearTimeout(captureFlowTimer);
    captureFlowTimer = undefined;
  }
}

export function formatElapsed(startedAt: number, now: number = Date.now()): string {
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  const hours = Math.floor(elapsed / 3600);
  const minutes = Math.floor((elapsed % 3600) / 60)
    .toString()
    .padStart(2, '0');
  const seconds = (elapsed % 60).toString().padStart(2, '0');
  return hours > 0 ? `${hours}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
}

function formatRecorderDate(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(date);
  } catch {
    return `${date.toLocaleDateString()}`;
  }
}

async function startCapturePort(
  mode: RecordingMode,
  tabId: number | undefined,
  includeMicrophone: boolean | undefined,
  displayTitle = '',
  participantEmails: string[] = []
): Promise<{ ok: boolean; error?: string; code?: string }> {
  const inc = includeMicrophone ?? (await getIncludeMicrophone());
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: 'paper-capture' });
    let settled = false;
    const cleanup = () => {
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(onDisconnect);
    };
    const finish = (result: { ok: boolean; error?: string; code?: string }) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      try {
        port.disconnect();
      } catch {
        // Ignore: disconnected ports throw here.
      }
      resolve(result);
    };
    const fail = (message: string) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new Error(message));
    };
    const onMessage = (message: unknown) => {
      if (typeof message !== 'object' || message === null) {
        fail('Invalid response from extension background.');
        return;
      }
      const result = message as { ok?: boolean; error?: string; code?: string };
      finish({
        ok: result.ok === true,
        error: typeof result.error === 'string' ? result.error : undefined,
        code: typeof result.code === 'string' ? result.code : undefined,
      });
    };
    const onDisconnect = () => {
      if (settled) {
        return;
      }
      fail(chrome.runtime.lastError?.message ?? 'Capture start was interrupted.');
    };
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(onDisconnect);
    port.postMessage({
      type: PAPER_MESSAGE.START_CAPTURE,
      mode,
      tabId,
      includeMicrophone: inc,
      displayTitle,
      participantEmails,
    });
  });
}

function getInPageHost(): HTMLElement | null {
  return document.getElementById(PAPER_INPAGE_HOST_ID);
}

/**
 * Paper opened in its own window (the fallback the worker opens on pages it cannot inject into,
 * such as chrome://) rather than in a meeting tab. That window can only stop a recording: tab
 * capture needs the Paper icon clicked on the meeting tab itself, so it never offers Record.
 */
function isStandaloneWindow(): boolean {
  return getInPageHost() == null;
}

function wireClose(wrap: HTMLElement): void {
  wrap.querySelectorAll('[data-paper-close]').forEach((button) => {
    button.addEventListener('click', () => {
      hidePaperUi();
    });
  });
}

function hidePaperUi(): void {
  const host = getInPageHost();
  if (host) {
    setHostStyles(host, { display: 'none' });
    return;
  }
  window.close();
}

function setInPageRecordingMode(enabled: boolean): void {
  const host = getInPageHost();
  if (!host) {
    return;
  }
  setHostStyles(host, {
    top: '16px',
    bottom: '',
    left: '',
    right: '16px',
    width: enabled ? PANEL_WIDTH.recording : PANEL_WIDTH.idle,
    height: '',
    'max-height': 'calc(100vh - 32px)',
    'border-radius': '16px',
    'overflow-y': 'auto',
  });
}

function setInPageDockMode(collapsed: boolean): void {
  const host = getInPageHost();
  if (!host) {
    return;
  }
  if (collapsed) {
    const rect = host.getBoundingClientRect();
    const size = DOCK_SIZE_PX;
    const margin = 16;
    const left = Math.max(margin, Math.min(window.innerWidth - size - margin, rect.right - size));
    const top = Math.max(margin, Math.min(window.innerHeight - size - margin, rect.top));
    setHostStyles(host, {
      right: '',
      bottom: '',
      left: `${left}px`,
      top: `${top}px`,
      width: `${size}px`,
      height: `${size}px`,
      'max-height': `${size}px`,
      'border-radius': '9999px',
      'overflow-y': 'visible',
    });
  } else {
    setInPageRecordingMode(true);
  }
}

/**
 * Make `handle` drag the inpage host element. A short tap (no movement past `clickThreshold`)
 * dispatches a synthetic `paper-drag-click` event so the caller can react to taps separately
 * from drags. Keyboard activation (Enter / Space) arrives as a normal `click` and is forwarded too.
 */
function attachHostDragHandle(handle: HTMLElement, opts?: { clickThreshold?: number }): void {
  const threshold = opts?.clickThreshold ?? 4;
  let dragging = false;
  let moved = false;
  let pointerId = 0;
  let startX = 0;
  let startY = 0;
  let hostLeft = 0;
  let hostTop = 0;

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') {
      return;
    }
    const host = getInPageHost();
    if (!host) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    moved = false;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    const rect = host.getBoundingClientRect();
    hostLeft = rect.left;
    hostTop = rect.top;
    setHostStyles(host, { right: '', bottom: '', left: `${hostLeft}px`, top: `${hostTop}px` });
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    const host = getInPageHost();
    if (!host) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moved && (Math.abs(dx) > threshold || Math.abs(dy) > threshold)) {
      moved = true;
    }
    if (!moved) return;
    const w = host.offsetWidth;
    const h = host.offsetHeight;
    const nextLeft = Math.max(0, Math.min(window.innerWidth - w, hostLeft + dx));
    const nextTop = Math.max(0, Math.min(window.innerHeight - h, hostTop + dy));
    setHostStyles(host, { left: `${nextLeft}px`, top: `${nextTop}px` });
  });

  const finish = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== pointerId) return;
    dragging = false;
    try {
      handle.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (!moved) {
      handle.dispatchEvent(new CustomEvent('paper-drag-click', { bubbles: false }));
    }
  };
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', () => {
    dragging = false;
  });
  handle.addEventListener('click', (e) => {
    // Pointer taps were handled on pointerup; only keyboard clicks (detail 0) are forwarded here.
    if (e.detail === 0) {
      handle.dispatchEvent(new CustomEvent('paper-drag-click', { bubbles: false }));
    }
  });
}

const brandHtml = `<div class="paper-brand">${doodleSvg('transcript', { strokeWidth: 2.6 })}<span>Paper</span></div>`;

function modeSwitchHtml(active: RecordingMode): string {
  return `
    <div class="paper-seg" role="group" aria-label="What to record" id="modeSwitch">
      <button type="button" class="paper-seg-btn" data-switch="video" aria-pressed="${active === 'video'}" aria-label="Video and audio" title="Video and audio">${doodleSvg('camera')}</button>
      <button type="button" class="paper-seg-btn" data-switch="audio" aria-pressed="${active === 'audio'}" aria-label="Audio only" title="Audio only">${doodleSvg('mic')}</button>
    </div>`;
}

function micRadioGroupHtml(micOn: boolean, extMicPrimed: boolean, embedSrc: string): string {
  const primer =
    micOn && !extMicPrimed
      ? `<div class="paper-primer">
  <p class="paper-hint">One time only: let Chrome use your microphone for Paper. Chrome asks right here, no new tab.</p>
  <iframe class="paper-primer-frame" id="paperMicPrimerFrame" title="Enable the microphone for Paper" allow="microphone" src="${embedSrc}"></iframe>
</div>`
      : '';
  return `<div class="paper-card" id="micCard">
  <p class="paper-kicker" id="micLabel">Microphone</p>
  <div class="paper-radios" id="micRadios" role="radiogroup" aria-labelledby="micLabel">
    <label class="paper-radio">
      <input type="radio" name="paperMic" value="off" ${micOn ? '' : 'checked'} />
      <span>Tab sound only</span>
    </label>
    <label class="paper-radio">
      <input type="radio" name="paperMic" value="on" ${micOn ? 'checked' : ''} />
      <span>Tab sound and my microphone</span>
    </label>
  </div>
  ${primer}
</div>`;
}

function renderSignIn(): void {
  clearCapturePoll();
  clearCaptureFlowTimer();
  onCaptureSignal = undefined;
  onMicPrimed = undefined;
  onTabVisible = undefined;
  const wrap = el(`
    <div class="paper-sheet" role="region" aria-label="Paper">
      <header class="paper-head">
        ${brandHtml}
        <button type="button" class="paper-iconbtn" data-paper-close aria-label="Close Paper" title="Close">${doodleSvg('x')}</button>
      </header>
      <div class="paper-intro">
        <h1 class="paper-h1">Be in the meeting. Paper takes the notes.</h1>
        <p class="paper-lead">Sign in once in your browser, from any tab. Then Paper records your Google Meet, Microsoft Teams and Zoom calls and writes the transcript and summary in your workspace.</p>
      </div>
      <button type="button" class="paper-btn paper-btn--strong paper-btn--block paper-btn--tall" id="openLogin">Continue in your browser</button>
    </div>
  `);
  getRoot().replaceChildren(wrap);
  wireClose(wrap);
  const openLogin = wrap.querySelector('#openLogin') as HTMLButtonElement;
  // One sign-in tab per click: a second click would mint a new state nonce and break the first tab.
  const login = singleFlight(async () => {
    openLogin.disabled = true;
    try {
      await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.OPEN_EXTENSION_LOGIN });
      await new Promise((r) => setTimeout(r, 2_000));
    } finally {
      openLogin.disabled = false;
    }
  });
  openLogin.addEventListener('click', () => {
    login.run();
  });
}

type StopResponse =
  | { ok: true; finalized?: boolean; pendingParts?: number; discarded?: boolean }
  | { ok: false; error?: string }
  | undefined;

/** What `GET_STATE` answers (see the worker). */
type PanelState = {
  ok?: boolean;
  capturing?: boolean;
  activeRecording?: { recordingId?: string; startedAt?: number } | null;
  paused?: boolean;
  recordedMs?: number | null;
  moments?: number;
  shortcuts?: Record<string, string>;
  capturedHere?: boolean | null;
};

/** The worker's state; undefined when it fails or (with `timeoutMs`) is slow to answer. */
async function fetchPanelState(timeoutMs?: number): Promise<PanelState | undefined> {
  const ask = (async () => {
    try {
      const s = (await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.GET_STATE })) as PanelState | undefined;
      return s?.ok ? s : undefined;
    } catch {
      return undefined;
    }
  })();
  if (timeoutMs == null) {
    return ask;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), timeoutMs);
  });
  try {
    return await Promise.race([ask, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The first paint waits at most this long for the worker; the view then syncs on its own. */
const FIRST_PAINT_STATE_WAIT_MS = 1_500;

type MeetingTab = { id: number; title: string; site: string; inCall: boolean };

const ctaLabelFor = (m: RecordingMode): string => (m === 'video' ? 'Record this tab' : 'Record this tab (audio only)');
const recorderModeLabelFor = (m: RecordingMode): string => (m === 'video' ? 'Video and audio' : 'Audio only');

/** The page's host name for the "this tab is not a call" text ('' when there is none). */
function pageHost(): string {
  try {
    return location.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Draws the panel with everything already read (`render` reads it in one go), so the first paint
 * is the right view: no network wait, no idle form flashing before a running recording.
 *
 * `signedOut`: the session expired while a recording runs. Show the recording view (Stop needs no
 * session) with a sign-in prompt instead of the sign-in screen, which would hide Stop.
 */
function renderReady(
  initialMode: RecordingMode,
  prefs: PanelPrefs,
  initialState: PanelState | undefined,
  opts?: { signedOut?: boolean }
): void {
  clearCapturePoll();
  /* Avoid a previous mount's setTimeout(leave) mutating a detached view; clear before replaceChildren. */
  clearCaptureFlowTimer();
  const signedOut = opts?.signedOut === true;
  const standalone = isStandaloneWindow();
  /** Record is offered only on a call's tab (Google Meet, Teams, Zoom); elsewhere the panel says where it is. */
  const canRecord = !standalone && isSupportedMeetingUrl(location.href);
  let mode = initialMode;
  const prefSession = signedOut ? null : prefs.session;
  let participantEmailsSectionEnabled = prefs.participantEmailsEnabled;
  const includeMic = prefs.includeMicrophone;
  // No microphone prompt (an iframe) where Record is not offered.
  const showMicPrimer = canRecord && !prefs.extMicPrimed;
  const host = pageHost();
  const toggleKey = initialState?.shortcuts?.['toggle-recording'];
  const idleTitle = canRecord ? 'Record this meeting' : standalone ? 'Paper is not recording' : 'This tab is not a call';
  const idleLead = canRecord
    ? 'Paper records this tab. When the call ends you get the recording, a transcript and a summary.'
    : `Paper records Google Meet, Microsoft Teams and Zoom calls, so Record only shows on a call’s tab${
        standalone || !host ? '' : `, not on ${host}`
      }.`;
  const wrap = el(`
    <div class="paper-layout">
      <div class="paper-sheet" role="region" aria-label="Paper">
        <header class="paper-head">
          ${brandHtml}
          <div class="paper-head-actions">
            ${canRecord ? modeSwitchHtml(mode) : ''}
            <button type="button" class="paper-iconbtn paper-iconbtn--grip" id="recMenu" hidden aria-pressed="false" aria-label="Compact recorder. Drag to move." title="Tap for a compact recorder. Drag to move.">${doodleSvg('grip')}</button>
            <button type="button" class="paper-iconbtn" id="headClose" hidden aria-label="Shrink the recorder to a dot" title="Shrink to a dot">${doodleSvg('minus')}</button>
          </div>
        </header>
        <section class="paper-stack" id="idleView" aria-label="Record">
          <div class="paper-intro">
            <h1 class="paper-h1" id="idleTitle"></h1>
            <p class="paper-lead" id="idleLead"></p>
            <p class="paper-hint" id="recordHint" ${canRecord ? 'hidden' : ''}></p>
          </div>
          <div class="paper-card" id="meetingTabs" hidden>
            <p class="paper-kicker" id="meetingTabsLabel">Your open calls</p>
            <div class="paper-tablist" id="meetingTabList" role="list" aria-labelledby="meetingTabsLabel"></div>
          </div>
          <div class="paper-stack" id="idleForm" ${canRecord ? '' : 'hidden'}>
            <div class="paper-card">
              <div class="paper-field">
                <label class="paper-kicker" for="recordingTitle">Title</label>
                <input class="paper-input" type="text" id="recordingTitle" name="recordingTitle" maxlength="512"
                  placeholder="Leave empty to name it automatically" spellcheck="true" autocomplete="off" />
              </div>
              <div class="paper-field" id="participantSectionWrap" ${participantEmailsSectionEnabled ? '' : 'hidden'}>
                <label class="paper-kicker" for="participantEmailDraft">Participants</label>
                <p class="paper-hint" id="participantHint">Optional. Up to ${MAX_RECORDING_PARTICIPANT_EMAILS} teammates from this workspace. They get one email when the summary is ready, and the meeting shows up under Shared with me.</p>
                <div class="paper-addrow">
                  <input type="email" class="paper-input" id="participantEmailDraft" placeholder="colleague@company.com"
                    spellcheck="false" autocomplete="off" aria-describedby="participantHint" />
                  <button type="button" class="paper-btn" id="participantAddBtn">Add</button>
                </div>
                <div class="paper-chips" id="participantChips" aria-live="polite"></div>
              </div>
            </div>
            ${micRadioGroupHtml(includeMic, !showMicPrimer, micGrantEmbedUrl())}
          </div>
          <div class="paper-status" id="status" aria-live="polite"></div>
          <button type="button" class="paper-btn paper-btn--strong paper-btn--block paper-btn--tall" id="go" ${canRecord ? '' : 'hidden'}>
            ${doodleSvg(mode === 'video' ? 'camera' : 'mic')}<span id="goLabel">${ctaLabelFor(mode)}</span>
          </button>
          <button type="button" class="paper-btn ${canRecord ? 'paper-btn--quiet ' : ''}paper-btn--block" id="capClose" data-paper-close>${standalone ? 'Close window' : 'Close'}</button>
          <label class="paper-check" ${standalone ? 'hidden' : ''}>
            <input type="checkbox" id="askToRecord" ${prefs.askToRecord ? 'checked' : ''} />
            <span>Remind me to record when a call starts (the Paper icon shows REC?)</span>
          </label>
        </section>
        <section class="paper-rec" id="recordingView" hidden data-phase="recording" data-panel="full" aria-label="Recording">
          <div class="paper-rec-top">
            <div class="paper-rec-pill">
              <span class="paper-rec-dot" aria-hidden="true"></span>
              <span class="paper-rec-timer" id="recTimer" role="timer" aria-label="Recording time">00:00</span>
              <span class="paper-rec-bars" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></span>
            </div>
          </div>
          <div class="paper-rec-stage">
            <button type="button" class="paper-rec-stop" id="stop" aria-label="Stop recording" title="Stop recording">
              <svg viewBox="0 0 96 96" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                <circle class="paper-rec-stop-fill" cx="48" cy="48" r="42" stroke="none"/>
                <path d="${STOP_RING_PATH}"/>
                <rect x="34" y="34" width="28" height="28" rx="6" fill="currentColor" stroke="none"/>
              </svg>
            </button>
            <p class="paper-rec-mode" id="recModeLabel"><span id="recModeText">${recorderModeLabelFor(mode)}</span> · <span id="recDate"></span></p>
            <div class="paper-rec-actions">
              <button type="button" class="paper-btn" id="recPause" aria-pressed="false" title="Pause the recording; nothing is recorded until you resume">
                <span id="recPauseLabel">Pause</span>
              </button>
              <button type="button" class="paper-btn" id="recMark" title="Mark this moment; it shows in the transcript">Mark moment</button>
            </div>
            <p class="paper-rec-keys" id="recKeys" hidden></p>
          </div>
          <div class="paper-status" id="recStatus" aria-live="polite"></div>
          <div class="paper-rec-cards">
            <div class="paper-rec-card">
              <p class="paper-kicker">State</p>
              <p class="paper-rec-value" id="recStateRow" aria-live="polite">
                <span class="paper-spin" id="recStateSpin" hidden aria-hidden="true"></span>
                <span id="recStateIcon" hidden>${doodleSvg('check', { strokeWidth: 4 })}</span>
                <span id="recState">Recording live</span>
              </p>
            </div>
            <div class="paper-rec-card">
              <p class="paper-kicker">Capture</p>
              <p class="paper-rec-value" id="recProgress">Saved as you go</p>
            </div>
          </div>
          <div class="paper-card" id="recAuthNote" hidden>
            <p class="paper-hint">Your Paper session expired. Sign in again so this recording can finish uploading.</p>
            <button type="button" class="paper-btn paper-btn--strong paper-btn--block" id="recSignIn">Sign in again</button>
          </div>
          <p class="paper-rec-foot">${doodleSvg('saved', { strokeWidth: 2.8 })}<span>Saved on this computer until it uploads</span></p>
        </section>
      </div>
      <button type="button" class="paper-dock" id="paperDock" hidden aria-label="Paper is recording. Open the recorder." title="Tap to open the recorder. Drag to move.">
        <svg class="paper-dock-ring" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true" focusable="false">
          <circle cx="32" cy="32" r="28" stroke="none"/>
          <path d="${DOCK_RING_PATH}"/>
        </svg>
        ${doodleSvg('transcript', { className: 'paper-dock-mark', strokeWidth: 3 })}
        <span class="paper-dock-dot" aria-hidden="true"></span>
      </button>
    </div>
  `);
  const root = getRoot();
  root.classList.toggle('paper--window', standalone);
  root.replaceChildren(wrap);
  wireClose(wrap);

  const idleView = wrap.querySelector('#idleView') as HTMLElement;
  const recordingView = wrap.querySelector('#recordingView') as HTMLElement;
  const status = wrap.querySelector('#status') as HTMLElement;
  const recStatus = wrap.querySelector('#recStatus') as HTMLElement;
  const stopBtn = wrap.querySelector('#stop') as HTMLButtonElement;
  const recStateSpin = wrap.querySelector('#recStateSpin') as HTMLElement;
  const recStateIcon = wrap.querySelector('#recStateIcon') as HTMLElement;
  const titleInput = wrap.querySelector('#recordingTitle') as HTMLInputElement;
  const goBtn = wrap.querySelector('#go') as HTMLButtonElement;
  const goLabel = wrap.querySelector('#goLabel') as HTMLElement;
  const recTimer = wrap.querySelector('#recTimer') as HTMLElement;
  const recDate = wrap.querySelector('#recDate') as HTMLElement;
  const recState = wrap.querySelector('#recState') as HTMLElement;
  const recProgress = wrap.querySelector('#recProgress') as HTMLElement;
  const recMenuBtn = wrap.querySelector('#recMenu') as HTMLButtonElement;
  const headCloseBtn = wrap.querySelector('#headClose') as HTMLButtonElement;
  const modeSwitch = wrap.querySelector('#modeSwitch') as HTMLElement | null;
  const pauseBtn = wrap.querySelector('#recPause') as HTMLButtonElement;
  const pauseLabel = wrap.querySelector('#recPauseLabel') as HTMLElement;
  const markBtn = wrap.querySelector('#recMark') as HTMLButtonElement;
  const recKeys = wrap.querySelector('#recKeys') as HTMLElement;
  const askToRecord = wrap.querySelector('#askToRecord') as HTMLInputElement | null;
  const idleTitleEl = wrap.querySelector('#idleTitle') as HTMLElement;
  const idleLeadEl = wrap.querySelector('#idleLead') as HTMLElement;
  const recordHint = wrap.querySelector('#recordHint') as HTMLElement;
  const meetingTabsCard = wrap.querySelector('#meetingTabs') as HTMLElement;
  const meetingTabList = wrap.querySelector('#meetingTabList') as HTMLElement;
  const participantSectionWrap = wrap.querySelector('#participantSectionWrap') as HTMLElement;
  const recModeText = wrap.querySelector('#recModeText') as HTMLElement;
  // Page-provided text (the host name) goes in as text, never as HTML.
  idleTitleEl.textContent = idleTitle;
  idleLeadEl.textContent = idleLead;
  /** Pause state and moments of the running recording, from the last state sync. */
  const liveState = { paused: false, moments: 0 };
  const dock = wrap.querySelector('#paperDock') as HTMLButtonElement;
  const recAuthNote = wrap.querySelector('#recAuthNote') as HTMLElement;
  let collapsed = false;
  /**
   * `stopping` from the Stop click until the worker answers; `saved` while the result is shown.
   * Capture-state syncs (poll, storage signal) must not tear the recorder down meanwhile.
   */
  let stopFlow: 'idle' | 'stopping' | 'saved' = 'idle';
  recDate.textContent = formatRecorderDate();
  recAuthNote.hidden = !signedOut;
  // Signed out: only a running recording is shown here (else the sign-in screen); no Record form flash.
  idleView.hidden = signedOut;
  const signIn = singleFlight(async () => {
    await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.OPEN_EXTENSION_LOGIN });
    await new Promise((r) => setTimeout(r, 2_000));
  });
  wrap.querySelector('#recSignIn')?.addEventListener('click', () => {
    signIn.run();
  });

  const participantChips = wrap.querySelector('#participantChips') as HTMLElement;
  const participantDraft = wrap.querySelector('#participantEmailDraft') as HTMLInputElement;
  const participantAddBtn = wrap.querySelector('#participantAddBtn') as HTMLButtonElement;
  const participantEmailsList: string[] = [];

  const renderParticipantChips = () => {
    participantChips.replaceChildren();
    const idleLocked = idleView.dataset.locked === 'true';
    for (const email of participantEmailsList) {
      const chip = document.createElement('span');
      chip.className = 'paper-chip';
      const label = document.createElement('span');
      label.className = 'paper-chip-text';
      label.textContent = email;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'paper-chip-remove';
      rm.dataset.email = email;
      rm.setAttribute('aria-label', `Remove ${email}`);
      rm.innerHTML = doodleSvg('x', { strokeWidth: 4 });
      rm.disabled = idleLocked;
      chip.append(label, rm);
      participantChips.appendChild(chip);
    }
  };

  const setIdleLocked = (locked: boolean) => {
    idleView.dataset.locked = locked ? 'true' : 'false';
    titleInput.disabled = locked;
    participantDraft.disabled = locked;
    participantAddBtn.disabled = locked;
    participantChips.querySelectorAll('button').forEach((b) => {
      (b as HTMLButtonElement).disabled = locked;
    });
    wrap.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((b) => {
      b.disabled = locked;
    });
    wrap.querySelectorAll<HTMLInputElement>('input[name="paperMic"]').forEach((b) => {
      b.disabled = locked;
    });
  };

  const setGoBusy = (busy: boolean, label = ctaLabelFor(mode)) => {
    goBtn.disabled = busy;
    goBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    goLabel.textContent = label;
  };

  const syncRecMenuPressed = () => {
    const minimal = recordingView.dataset.panel === 'minimal';
    recMenuBtn.setAttribute('aria-pressed', minimal ? 'true' : 'false');
  };

  const collapseToDock = () => {
    if (!root.classList.contains('paper--recording')) {
      return;
    }
    collapsed = true;
    dock.hidden = false;
    root.classList.add('paper--collapsed');
    setInPageDockMode(true);
    dock.focus({ preventScroll: true });
  };

  const expandFromDock = () => {
    const wasCollapsed = collapsed;
    collapsed = false;
    dock.hidden = true;
    root.classList.remove('paper--collapsed');
    setInPageDockMode(false);
    if (wasCollapsed) {
      headCloseBtn.focus({ preventScroll: true });
    }
  };

  /** Video / audio switch: updates this view in place (no re-render, no network). */
  const applyMode = (next: RecordingMode) => {
    mode = next;
    wrap.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((b) => {
      b.setAttribute('aria-pressed', b.getAttribute('data-switch') === next ? 'true' : 'false');
    });
    goBtn.querySelector('svg')?.replaceWith(el(doodleSvg(next === 'video' ? 'camera' : 'mic')));
    if (goBtn.getAttribute('aria-busy') !== 'true') {
      goLabel.textContent = ctaLabelFor(next);
    }
    recModeText.textContent = recorderModeLabelFor(next);
  };
  wrap.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((b) => {
    b.addEventListener('click', () => {
      const parsed = recordingModeSchema.safeParse(b.getAttribute('data-switch'));
      if (!parsed.success || b.disabled || parsed.data === mode) return;
      applyMode(parsed.data);
      // Remembered for the next panel and for the Alt+Shift+R shortcut.
      void setRecordingMode(parsed.data).catch(() => undefined);
    });
  });
  wrap.querySelectorAll<HTMLInputElement>('input[name="paperMic"]').forEach((rad) => {
    rad.addEventListener('change', async () => {
      const on = (wrap.querySelector('input[name="paperMic"]:checked') as HTMLInputElement | null)?.value === 'on';
      await setIncludeMicrophone(on);
    });
  });

  /**
   * The grip is a dual-purpose control: drag to move the panel, tap (or Enter / Space) to toggle
   * the full / compact recording layout.
   */
  attachHostDragHandle(recMenuBtn);
  recMenuBtn.addEventListener('paper-drag-click', () => {
    recordingView.dataset.panel = recordingView.dataset.panel === 'minimal' ? 'full' : 'minimal';
    syncRecMenuPressed();
  });
  syncRecMenuPressed();

  /** Dock: drag to reposition, tap (or Enter / Space) to expand back to the recorder. */
  attachHostDragHandle(dock);
  dock.addEventListener('paper-drag-click', () => {
    expandFromDock();
  });

  headCloseBtn.addEventListener('click', () => {
    collapseToDock();
  });

  const showStatus = (target: HTMLElement, kind: 'info' | 'error', message: string) => {
    target.replaceChildren();
    delete target.dataset.kind;
    target.removeAttribute('role');
    if (!message.trim()) {
      return;
    }
    target.dataset.kind = kind;
    if (kind === 'error') {
      target.setAttribute('role', 'alert');
      const icon = document.createElement('span');
      icon.innerHTML = doodleSvg('alert', { strokeWidth: 3.4 });
      target.appendChild(icon.firstElementChild as Element);
    }
    const text = document.createElement('span');
    text.textContent = message;
    target.appendChild(text);
  };
  const setStatus = (kind: 'info' | 'error', message: string) => showStatus(status, kind, message);
  const setRecStatus = (kind: 'info' | 'error', message: string) => showStatus(recStatus, kind, message);

  const normalizeCaptureError = (value: unknown): { kind: 'info' | 'error'; message: string } => {
    const raw = String(value ?? '').replace(/^Error:\s*/, '').trim();
    if (!raw) {
      return { kind: 'error', message: 'Could not start recording. Try again.' };
    }
    if (raw === PAPER_CAPTURE_ERROR.MIC_DENIED || raw === 'Microphone permission denied') {
      return { kind: 'error', message: MIC_DENIED_MESSAGE };
    }
    if (raw.toLowerCase().includes('already recording in another tab')) {
      return { kind: 'error', message: 'Paper is already recording in another tab. Stop that recording first.' };
    }
    if (raw.toLowerCase().includes('already starting')) {
      return { kind: 'info', message: 'Paper is already starting a recording. It appears here in a moment.' };
    }
    if (raw.toLowerCase().includes('active stream')) {
      return {
        kind: 'error',
        message: 'This tab is already being captured (by Paper or another extension). Stop that capture, then try again.',
      };
    }
    if (raw === 'Share cancelled.' || raw === 'Share canceled.') {
      return { kind: 'info', message: 'Selection cancelled. Pick a meeting when you are ready.' };
    }
    if (raw.includes('No audio in the shared source')) {
      return {
        kind: 'error',
        message: 'This tab has no sound to record. Make sure the meeting is playing in this tab, then try again.',
      };
    }
    if (
      raw.toLowerCase().includes('error starting tab capture') ||
      raw.toLowerCase().includes('tabcapture:')
    ) {
      return {
        kind: 'error',
        message:
          'Chrome refused to record this tab. Click the Paper icon in the toolbar on this tab, then click Record again.',
      };
    }
    if (raw.toLowerCase().includes('a target tab is required')) {
      return {
        kind: 'error',
        message: 'No active tab found. Switch to the tab you want to record and try again.',
      };
    }
    if (raw.toLowerCase().includes('extension manifest must request permission')) {
      return {
        kind: 'error',
        message: 'A permission is missing. Reload Paper on chrome://extensions, then try again.',
      };
    }
    if (raw.toLowerCase().includes('could not reach the paper api')) {
      return {
        kind: 'error',
        message: 'Paper cannot reach its server. Check your connection and try again.',
      };
    }
    if (
      /Permission denied|Permission dismissed|NotAllowed|microphone is unavailable|mic is unavailable|NotReadableError/i.test(raw)
    ) {
      return {
        kind: 'error',
        message:
          'The microphone was blocked or is unavailable. Use “Enable microphone” in the Microphone section, allow it, then click Record again.',
      };
    }
    if (raw === 'Capture start was interrupted.') {
      return {
        kind: 'error',
        message: 'Recording did not start. Try again. If it keeps failing, reload this tab.',
      };
    }
    return { kind: 'error', message: raw };
  };

  participantAddBtn.addEventListener('click', () => {
    const parsed = normalizeParticipantEmail(participantDraft.value);
    if (!parsed) {
      setStatus('error', 'Enter a valid email address.');
      return;
    }
    if (participantEmailsList.includes(parsed)) {
      setStatus('info', 'That email is already listed.');
      participantDraft.value = '';
      return;
    }
    if (participantEmailsList.length >= MAX_RECORDING_PARTICIPANT_EMAILS) {
      setStatus('error', `You can add up to ${MAX_RECORDING_PARTICIPANT_EMAILS} participants.`);
      return;
    }
    participantEmailsList.push(parsed);
    participantDraft.value = '';
    setStatus('info', '');
    renderParticipantChips();
  });

  participantDraft.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      participantAddBtn.click();
    }
  });

  participantChips.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const btn = t.closest('button[data-email]') as HTMLButtonElement | null;
    if (!btn?.dataset.email || idleView.dataset.locked === 'true') {
      return;
    }
    const em = btn.dataset.email;
    const idx = participantEmailsList.indexOf(em);
    if (idx >= 0) {
      participantEmailsList.splice(idx, 1);
      renderParticipantChips();
    }
  });

  /**
   * The timer: recorded time at the last state read plus the time since, while not paused. Ticks
   * on its own between reads, so it never stutters on a slow answer from the worker.
   */
  const timer = { baseMs: 0, at: 0, running: false };
  const paintTimer = () => {
    const ms = timer.baseMs + (timer.running ? performance.now() - timer.at : 0);
    const text = formatElapsed(0, ms);
    if (recTimer.textContent !== text) {
      recTimer.textContent = text;
    }
  };
  const setTimer = (ms: number, running: boolean) => {
    timer.baseMs = Math.max(0, ms);
    timer.at = performance.now();
    timer.running = running;
    paintTimer();
  };
  /** Timer from the recorder's recorded time (pauses excluded), else from the start time. */
  const syncTimer = (startedAt?: number, recordedMs?: number | null) => {
    if (typeof recordedMs === 'number') {
      setTimer(recordedMs, !liveState.paused);
    } else if (typeof startedAt === 'number') {
      setTimer(Date.now() - startedAt, !liveState.paused);
    }
  };

  const ensureCapturePoll = () => {
    if (!capturePoll) {
      capturePoll = setInterval(() => {
        void syncCaptureState();
      }, CAPTURE_POLL_MS);
    }
    if (!captureTick) {
      captureTick = setInterval(paintTimer, TIMER_TICK_MS);
    }
  };

  /** The words and icon in the State / Capture cards. */
  const setRecCards = (state: string, capture: string, icon: 'none' | 'spin' | 'check' = 'none') => {
    recState.textContent = state;
    recProgress.textContent = capture;
    recStateSpin.hidden = icon !== 'spin';
    recStateIcon.hidden = icon !== 'check';
  };

  /** Recording runs in a different tab: say so (Stop still works from here). */
  const showRecordingElsewhere = (elsewhere: boolean) => {
    if (recordingView.dataset.phase !== 'recording') {
      return;
    }
    setRecCards(
      elsewhere ? 'Recording in another tab' : liveState.paused ? 'Paused' : 'Recording live',
      elsewhere
        ? 'Stop it here or from that tab'
        : liveState.moments > 0
          ? `Saved as you go · ${liveState.moments} ${liveState.moments === 1 ? 'moment' : 'moments'} marked`
          : 'Saved as you go'
    );
  };

  /** Pause button, paused look and shortcut hint. */
  const applyLiveUi = (shortcuts?: Record<string, string>) => {
    recordingView.dataset.paused = liveState.paused ? 'true' : 'false';
    pauseBtn.setAttribute('aria-pressed', liveState.paused ? 'true' : 'false');
    pauseLabel.textContent = liveState.paused ? 'Resume' : 'Pause';
    if (shortcuts) {
      const hints = [
        shortcuts['pause-recording'] ? `${shortcuts['pause-recording']} pause` : '',
        shortcuts['mark-moment'] ? `${shortcuts['mark-moment']} mark a moment` : '',
        shortcuts['toggle-recording'] ? `${shortcuts['toggle-recording']} stop` : '',
      ].filter(Boolean);
      recKeys.textContent = hints.length > 0 ? `Shortcuts: ${hints.join(' · ')}` : '';
      recKeys.hidden = hints.length === 0;
    }
  };

  const applyCaptureState = (startedAt?: number, opts?: { animate?: boolean; recordedMs?: number | null }) => {
    const animate = opts?.animate === true;
    ensureCapturePoll();
    const alreadyShowing = !recordingView.hidden && root.classList.contains('paper--recording') && !animate;
    if (alreadyShowing) {
      syncTimer(startedAt, opts?.recordedMs);
      return;
    }
    clearCaptureFlowTimer();
    stopFlow = 'idle';
    recordingView.dataset.phase = 'recording';
    recordingView.dataset.panel = 'full';
    syncRecMenuPressed();
    setIdleLocked(true);
    idleView.hidden = true;
    if (modeSwitch) modeSwitch.hidden = true;
    recMenuBtn.hidden = standalone;
    headCloseBtn.hidden = standalone;
    recordingView.hidden = false;
    recordingView.classList.toggle('paper-rec-in', animate);
    root.classList.add('paper--recording');
    setInPageRecordingMode(true);
    stopBtn.disabled = false;
    if (typeof opts?.recordedMs === 'number' || typeof startedAt === 'number') {
      syncTimer(startedAt, opts?.recordedMs);
    } else {
      // Just started here: count from zero until the recorder reports its time.
      setTimer(0, true);
    }
    pauseBtn.disabled = false;
    markBtn.disabled = false;
    setRecCards(liveState.paused ? 'Paused' : 'Recording live', 'Saved as you go');
    setRecStatus('info', '');
    setStatus('info', '');
  };

  const leaveCaptureState = () => {
    clearCaptureFlowTimer();
    clearCapturePoll();
    stopFlow = 'idle';
    if (signedOut) {
      // Recording is over and there is no session: show the sign-in screen.
      void render();
      return;
    }
    if (collapsed) {
      expandFromDock();
    }
    recordingView.dataset.phase = 'recording';
    recordingView.dataset.panel = 'full';
    syncRecMenuPressed();
    setIdleLocked(false);
    idleView.hidden = false;
    if (modeSwitch) modeSwitch.hidden = false;
    recMenuBtn.hidden = true;
    headCloseBtn.hidden = true;
    recordingView.hidden = true;
    recordingView.classList.remove('paper-rec-in');
    root.classList.remove('paper--recording');
    setInPageRecordingMode(false);
    stopBtn.disabled = false;
    setTimer(0, false);
    liveState.paused = false;
    liveState.moments = 0;
    applyLiveUi();
    setRecCards('Recording live', 'Saved as you go');
    setRecStatus('info', '');
    setGoBusy(false);
    participantEmailsList.length = 0;
    participantDraft.value = '';
    renderParticipantChips();
    if (!canRecord) {
      void loadMeetingTabs();
    }
  };

  /** Show what the worker reported. True while a recording runs. */
  const applyState = (s: PanelState): boolean => {
    try {
      if (stopFlow !== 'idle') {
        // Mid-stop or showing the saved result: the stop flow decides what comes next.
        return s.capturing === true;
      }
      if (s.capturing && s.activeRecording?.recordingId) {
        const startedAt = typeof s.activeRecording.startedAt === 'number' ? s.activeRecording.startedAt : undefined;
        liveState.paused = s.paused === true;
        liveState.moments = typeof s.moments === 'number' ? s.moments : 0;
        applyCaptureState(startedAt, { animate: false, recordedMs: typeof s.recordedMs === 'number' ? s.recordedMs : null });
        applyLiveUi(s.shortcuts && typeof s.shortcuts === 'object' ? (s.shortcuts as Record<string, string>) : undefined);
        showRecordingElsewhere(s.capturedHere === false);
        return true;
      }
      // Only tear down a recording view; an idle form (title, participants being typed) stays.
      if (root.classList.contains('paper--recording') || signedOut) {
        leaveCaptureState();
      }
      return false;
    } catch {
      return false;
    }
  };

  const syncCaptureState = async (): Promise<boolean> => {
    const s = await fetchPanelState();
    if (!s || !wrap.isConnected) {
      return false;
    }
    return applyState(s);
  };

  /** Show how the stop ended inside the recorder, then return to the idle view. */
  const showStopOutcome = (r: { finalized?: boolean; pendingParts?: number; discarded?: boolean }) => {
    stopFlow = 'saved';
    recordingView.dataset.phase = 'saved';
    stopBtn.disabled = true;
    let idleMessage: string;
    if (r.discarded) {
      setRecCards('Recording deleted', 'Nothing more was uploaded');
      idleMessage = 'This recording was deleted in Paper, so nothing more was uploaded.';
    } else if (r.finalized === false) {
      const n = r.pendingParts ?? 0;
      setRecCards('Saved on this computer', `${n} ${n === 1 ? 'part is' : 'parts are'} still uploading`, 'check');
      setRecStatus('info', 'The rest uploads in the background and finishes on its own, even after a restart.');
      idleMessage = `Recording saved on this computer. ${n} ${n === 1 ? 'part is' : 'parts are'} still uploading in the background and will finish on their own, even after a restart.`;
    } else {
      setRecCards('Saved', 'Opening the recording page', 'check');
      idleMessage = 'Your recording is saved. The recording page opened in a new tab.';
    }
    captureFlowTimer = setTimeout(() => {
      leaveCaptureState();
      setStatus('info', idleMessage);
    }, 2_200);
  };

  pauseBtn.addEventListener('click', async () => {
    if (pauseBtn.disabled || stopFlow !== 'idle') {
      return;
    }
    pauseBtn.disabled = true;
    try {
      const r = (await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.SET_PAUSED, paused: !liveState.paused })) as
        | { ok: true; paused: boolean; recordedMs: number }
        | { ok: false; error: string }
        | undefined;
      if (r?.ok) {
        liveState.paused = r.paused;
        setTimer(r.recordedMs, !r.paused);
        applyLiveUi();
        showRecordingElsewhere(false);
        setRecStatus('info', r.paused ? 'Paused. Nothing is recorded until you resume.' : '');
      } else {
        setRecStatus('error', r?.error ?? 'Could not pause the recording.');
      }
    } catch (e) {
      setRecStatus('error', e instanceof Error ? e.message : String(e));
    } finally {
      pauseBtn.disabled = false;
    }
  });

  markBtn.addEventListener('click', async () => {
    if (markBtn.disabled || stopFlow !== 'idle') {
      return;
    }
    markBtn.disabled = true;
    try {
      const r = (await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.MARK_MOMENT })) as
        | { ok: true; offsetMs: number; count: number }
        | { ok: false; error: string }
        | undefined;
      if (r?.ok) {
        liveState.moments = r.count;
        showRecordingElsewhere(false);
        setRecStatus('info', `Moment marked at ${formatElapsed(0, r.offsetMs)}. It shows in the transcript.`);
      } else {
        setRecStatus('error', r?.error ?? 'Could not mark the moment.');
      }
    } catch (e) {
      setRecStatus('error', e instanceof Error ? e.message : String(e));
    } finally {
      // A short pause between marks: one click, one moment.
      setTimeout(() => {
        markBtn.disabled = false;
      }, 600);
    }
  });

  if (askToRecord) {
    askToRecord.addEventListener('change', () => {
      void chrome.storage.local.set({ [PAPER_ASK_TO_RECORD_KEY]: askToRecord.checked }).catch(() => undefined);
    });
  }

  stopBtn.addEventListener('click', async () => {
    // Synchronous guard: a double click must send one Stop.
    if (stopFlow !== 'idle' || stopBtn.disabled) {
      return;
    }
    stopFlow = 'stopping';
    stopBtn.disabled = true;
    pauseBtn.disabled = true;
    markBtn.disabled = true;
    clearCapturePoll();
    recordingView.dataset.phase = 'finishing';
    setRecCards('Wrapping up', 'Finishing the upload', 'spin');
    setRecStatus('info', '');
    try {
      const r = (await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.STOP_CAPTURE })) as StopResponse;
      if (r && r.ok === false) {
        throw new Error(r.error ?? 'Upload did not complete');
      }
      showStopOutcome(r ?? {});
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      stopFlow = 'idle';
      recordingView.dataset.phase = 'recording';
      stopBtn.disabled = false;
      setRecCards('Recording live', 'Saved as you go');
      setRecStatus(
        'error',
        `Could not stop the recording: ${raw.replace(/^Error:\s*/, '').replace(/\.$/, '')}. Try Stop again.`
      );
      ensureCapturePoll();
    }
  });

  const startFlight = singleFlight(async () => {
    if (!canRecord || root.classList.contains('paper--recording')) {
      return;
    }
    // Busy before the first await: a second click while storage is read must not start twice.
    setGoBusy(true, 'Starting…');
    setStatus('info', '');
    try {
      const wantMic = await getIncludeMicrophone();
      if (wantMic && !(await getExtMicPrimer())) {
        setStatus(
          'error',
          'Use “Enable microphone” in the Microphone section above, allow it, then click Record again.'
        );
        return;
      }
      setIdleLocked(true);
      clearCapturePoll();
      const r = await startCapturePort(
        mode,
        undefined,
        wantMic,
        titleInput.value,
        participantEmailsSectionEnabled ? [...participantEmailsList] : []
      );
      if (r?.ok) {
        applyCaptureState(undefined, { animate: true });
        await syncCaptureState();
      } else if (r?.code === PAPER_CAPTURE_ERROR.ALREADY_RECORDING) {
        // Another tab is recording: show it here (with Stop) instead of an idle Record button.
        if (!(await syncCaptureState())) {
          const out = normalizeCaptureError(r.error ?? r.code);
          setStatus(out.kind, out.message);
        }
      } else if (r?.code === PAPER_CAPTURE_ERROR.ALREADY_STARTING) {
        const out = normalizeCaptureError(r.error ?? 'already starting');
        setStatus(out.kind, out.message);
      } else {
        // Still on the idle form (it is unlocked in `finally`): keep the title and participants.
        const out = normalizeCaptureError(r?.code === PAPER_CAPTURE_ERROR.MIC_DENIED ? r.code : (r?.error ?? 'Failed to start capture'));
        setStatus(out.kind, out.message);
        if (r?.code === PAPER_CAPTURE_ERROR.MIC_DENIED && (await getExtMicPrimer())) {
          // The one-time mic grant was revoked: clear it so “Enable microphone” shows again. The
          // storage change re-renders this view, so carry the message over.
          pendingStatus = out;
          await chrome.storage.local.remove(PAPER_EXT_MIC_PRIMER_KEY);
        }
      }
    } catch (e) {
      const out = normalizeCaptureError(e);
      setStatus(out.kind, out.message);
    } finally {
      if (!root.classList.contains('paper--recording')) {
        setIdleLocked(false);
        setGoBusy(false);
      }
    }
  });
  goBtn.addEventListener('click', () => {
    startFlight.run();
  });
  if (pendingStatus) {
    setStatus(pendingStatus.kind, pendingStatus.message);
    pendingStatus = undefined;
  }
  // Idle panels do not poll: the worker writes PAPER_CAPTURE_SIGNAL_KEY on every start/stop/pause.
  onCaptureSignal = () => {
    if (!startFlight.busy && stopFlow === 'idle') {
      void syncCaptureState();
    }
  };
  onMicPrimed = () => {
    wrap.querySelector('.paper-primer')?.remove();
  };
  onTabVisible = () => {
    if (!canRecord && !idleView.hidden) {
      void loadMeetingTabs();
    }
  };

  // Where Record is not offered: say where it is, and offer the open calls.
  const shortcutHint = toggleKey ? `, or press ${toggleKey}` : '';
  const showMeetingTabs = (tabs: MeetingTab[]) => {
    meetingTabList.replaceChildren();
    for (const t of tabs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'paper-btn paper-btn--block paper-tabbtn';
      b.setAttribute('role', 'listitem');
      const site = document.createElement('span');
      site.className = 'paper-tabbtn-site';
      site.textContent = t.inCall ? `${t.site} · in a call` : t.site;
      const title = document.createElement('span');
      title.className = 'paper-tabbtn-title';
      title.textContent = t.title;
      b.append(site, title);
      b.title = `Switch to ${t.title}`;
      b.addEventListener('click', () => {
        void switchToTab(t.id, b);
      });
      meetingTabList.append(b);
    }
    meetingTabsCard.hidden = tabs.length === 0;
    recordHint.textContent =
      tabs.length > 0
        ? `Switch to your call, then click the Paper icon in the toolbar there${shortcutHint}.`
        : `Open your call in Google Meet, Microsoft Teams or Zoom in Chrome, then click the Paper icon in the toolbar on that tab${shortcutHint}.`;
  };
  const loadMeetingTabs = async () => {
    try {
      const r = (await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.LIST_MEETING_TABS })) as
        | { ok?: boolean; tabs?: MeetingTab[] }
        | undefined;
      if (!wrap.isConnected) return;
      showMeetingTabs(r?.ok && Array.isArray(r.tabs) ? r.tabs : []);
    } catch {
      if (wrap.isConnected) showMeetingTabs([]);
    }
  };
  const switchToTab = async (tabId: number, button: HTMLButtonElement) => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const r = (await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.FOCUS_TAB, tabId })) as
        | { ok?: boolean; error?: string }
        | undefined;
      if (r?.ok) {
        // That tab is in front now; this panel has done its job.
        hidePaperUi();
        return;
      }
      setStatus('info', r?.error ?? 'That meeting tab was closed.');
    } catch {
      setStatus('info', 'That meeting tab was closed.');
    } finally {
      button.disabled = false;
    }
    void loadMeetingTabs();
  };
  if (!canRecord) {
    showMeetingTabs([]);
    if (!signedOut) {
      void loadMeetingTabs();
    }
  }

  // The first paint already shows a running recording (state read before drawing).
  if (initialState) {
    applyState(initialState);
  } else {
    void syncCaptureState();
  }

  // The participants setting: shown from the last known value, refreshed without blocking the panel.
  if (canRecord && prefSession?.accessToken) {
    void refreshParticipantEmailsEnabled(prefSession.accessToken).then((enabled) => {
      if (enabled === null || enabled === participantEmailsSectionEnabled || !wrap.isConnected) {
        return;
      }
      participantEmailsSectionEnabled = enabled;
      participantSectionWrap.hidden = !enabled;
      if (!enabled) {
        participantEmailsList.length = 0;
        participantDraft.value = '';
        renderParticipantChips();
      }
    });
  }
}

async function render(): Promise<void> {
  const seq = ++renderSeq;
  // Storage and the worker's state in parallel: one wait, then a synchronous draw.
  const [prefs, state] = await Promise.all([getPanelPrefs(), fetchPanelState(FIRST_PAINT_STATE_WAIT_MS)]);
  if (seq !== renderSeq) {
    return;
  }
  const session = prefs.session;
  if (!session) {
    // Signed out, the panel must still show Stop for a running recording: wait for the answer.
    const known = state ?? (await fetchPanelState());
    if (seq !== renderSeq) {
      return;
    }
    if (known?.capturing === true) {
      renderReady(prefs.recordingMode ?? 'video', prefs, known, { signedOut: true });
      return;
    }
    renderSignIn();
    return;
  }
  if (session.workspaceId && session.workspaceId !== prefs.storedWorkspaceId) {
    void setWorkspaceId(session.workspaceId).catch(() => undefined);
  }
  const mode = prefs.recordingMode ?? 'video';
  if (!prefs.recordingMode) {
    void setRecordingMode(mode).catch(() => undefined);
  }
  renderReady(mode, prefs, state);
}

let watching = false;
function watchSessionRerender(): void {
  if (watching || typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return;
  }
  watching = true;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') {
      return;
    }
    if (changes[PAPER_SESSION_KEY]) {
      void render();
      return;
    }
    if (changes[PAPER_EXT_MIC_PRIMER_KEY]) {
      // Allowed: drop the prompt in place (keeps a typed title). Revoked: redraw to ask again.
      if (changes[PAPER_EXT_MIC_PRIMER_KEY].newValue === true && onMicPrimed) {
        onMicPrimed();
      } else {
        void render();
      }
      return;
    }
    if (changes[PAPER_CAPTURE_SIGNAL_KEY]) {
      onCaptureSignal?.();
    }
  });
}

/** Entry for the stand-alone window and for in-page `inpage.js` (same root id). */
export async function startPaperUi(): Promise<void> {
  watchSessionRerender();
  watchTabVisibility();
  await render();
}

let watchingVisibility = false;
/** Once per page: tell the mounted view when this tab comes to the front again. */
function watchTabVisibility(): void {
  if (watchingVisibility || typeof document === 'undefined') {
    return;
  }
  watchingVisibility = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      onTabVisible?.();
    }
  });
}
