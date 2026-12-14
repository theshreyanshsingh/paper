import {
  MAX_RECORDING_PARTICIPANT_EMAILS,
  normalizeParticipantEmail,
  PAPER_EXT_MIC_PRIMER_KEY,
  PAPER_SESSION_KEY,
  paperUiCopy,
  recordingModeSchema,
  type RecordingMode,
} from '@paper/shared';
import { PAPER_CAPTURE_ERROR, PAPER_CAPTURE_SIGNAL_KEY, PAPER_MESSAGE } from '../../src/lib/messages';
import { PAPER_INPAGE_HOST_ID, PAPER_EXT_ROOT_ID } from '../../src/lib/inpage-ids';
import {
  fetchExtensionParticipantEmailsEnabled,
  getApiBaseUrl,
  getExtMicPrimer,
  getIncludeMicrophone,
  getRecordingMode,
  getSession,
  setIncludeMicrophone,
  setRecordingMode,
  setWorkspaceId,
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

function openUrlInNewTab(url: string): void {
  void chrome.runtime.sendMessage({ type: PAPER_MESSAGE.OPEN_URL_IN_NEW_TAB, url });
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

/** Inline SVGs: Loom-style outline icons, Paper neutral stroke. */
const svg = (paths: string) =>
  `<svg class="paper-cap-svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const IC = {
  videoCam: svg(
    '<path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>'
  ),
  x: svg('<path d="M18 6L6 18M6 6l12 12"/>'),
  more: svg('<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>'),
  open: svg(
    '<path d="M14 5h5v5"/><path d="M10 14L19 5"/><path d="M19 13v4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4"/>'
  ),
  audio: svg(
    '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/>'
  ),
};

let capturePoll: ReturnType<typeof setInterval> | undefined;

/** Fired from stop (delayed leave) or cleared when capture UI is re-applied. */
let captureFlowTimer: ReturnType<typeof setTimeout> | undefined;

/** Set by the mounted view: re-sync with the worker when capture starts or stops in any tab. */
let onCaptureSignal: (() => void) | undefined;

/** Status for the next `renderReady` (survives the re-render a storage change triggers). */
let pendingStatus: { kind: 'info' | 'error'; message: string } | undefined;

const MIC_DENIED_MESSAGE =
  'Chrome blocked the microphone for Paper. Use “Enable microphone” below and allow it, or choose “Tab or system sound only”.';

function clearCapturePoll(): void {
  if (!capturePoll) {
    return;
  }
  clearInterval(capturePoll);
  capturePoll = undefined;
}

function clearCaptureFlowTimer(): void {
  if (captureFlowTimer) {
    clearTimeout(captureFlowTimer);
    captureFlowTimer = undefined;
  }
}

/** Always target the current `#go` node`goBtn` in a prior `renderReady` can be detached after `render()`. */
function setGoCtaLabelText(text: string) {
  const last = getRoot()
    .querySelector<HTMLButtonElement>('#go')
    ?.querySelector<HTMLSpanElement>('span:last-child');
  if (last) {
    last.textContent = text;
  }
}

function formatElapsed(startedAt: number): string {
  const elapsed = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const minutes = Math.floor(elapsed / 60)
    .toString()
    .padStart(2, '0');
  const seconds = (elapsed % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function formatRecorderDate(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'numeric',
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

function wireClose(wrap: HTMLElement): void {
  wrap.querySelectorAll('[data-paper-close]').forEach((button) => {
    button.addEventListener('click', () => {
      hidePaperUi();
    });
  });
}

function hidePaperUi(): void {
  const host = document.getElementById(PAPER_INPAGE_HOST_ID);
  if (host) {
    host.style.display = 'none';
    return;
  }
  window.close();
}

function getInPageHost(): HTMLElement | null {
  return document.getElementById(PAPER_INPAGE_HOST_ID);
}

function setInPageRecordingMode(enabled: boolean): void {
  const host = getInPageHost();
  if (!host) {
    return;
  }
  host.style.top = '16px';
  host.style.bottom = 'auto';
  host.style.left = '';
  host.style.right = '16px';
  host.style.width = enabled ? 'min(392px,calc(100vw - 24px))' : 'min(360px,calc(100vw - 32px))';
  host.style.height = '';
  host.style.maxHeight = 'calc(100vh - 32px)';
  host.style.borderRadius = '20px';
  /* Single elevation: only `.paper-popup-layout` (shadow DOM) draws the card drop shadow. */
  host.style.boxShadow = 'none';
}

function setInPageDockMode(collapsed: boolean): void {
  const host = getInPageHost();
  if (!host) {
    return;
  }
  if (collapsed) {
    const rect = host.getBoundingClientRect();
    const targetSize = 64;
    const margin = 16;
    const left = Math.max(margin, Math.min(window.innerWidth - targetSize - margin, rect.right - targetSize));
    const top = Math.max(margin, Math.min(window.innerHeight - targetSize - margin, rect.top));
    host.style.right = '';
    host.style.bottom = '';
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;
    host.style.width = `${targetSize}px`;
    host.style.height = `${targetSize}px`;
    host.style.maxHeight = `${targetSize}px`;
    host.style.borderRadius = '9999px';
    /* `.paper-dock` carries the circular shadow; host shadow + dock = double ring. */
    host.style.boxShadow = 'none';
  } else {
    setInPageRecordingMode(true);
  }
}

/**
 * Make `handle` drag the inpage host element. A short tap (no movement past `clickThreshold`)
 * dispatches a synthetic `paper-drag-click` event so the caller can react to taps separately
 * from drags.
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
  handle.style.touchAction = 'none';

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
    host.style.right = '';
    host.style.bottom = '';
    host.style.left = `${hostLeft}px`;
    host.style.top = `${hostTop}px`;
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
    host.style.left = `${nextLeft}px`;
    host.style.top = `${nextTop}px`;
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
}

function modeTabsHtml(active: RecordingMode): string {
  const vCls = active === 'video' ? 'paper-cap-tab is-on' : 'paper-cap-tab';
  const aCls = active === 'audio' ? 'paper-cap-tab is-on' : 'paper-cap-tab';
  return `
    <div class="paper-cap-tabs" role="tablist" aria-label="Capture type">
      <button type="button" class="${vCls}" role="tab" data-switch="video" aria-selected="${active === 'video'}" title="Video + audio (tab)">${IC.videoCam}</button>
      <button type="button" class="${aCls}" role="tab" data-switch="audio" aria-selected="${active === 'audio'}" title="Audio only">${IC.audio}</button>
    </div>`;
}

function micRadioGroupHtml(micOn: boolean, extMicPrimed: boolean, embedSrc: string): string {
  const primer =
    micOn && !extMicPrimed
      ? `<div class="paper-mic-primer-wrap">
  <p class="paper-cap-hint paper-mic-primer-hint">One-time: click below so Chrome can allow the microphone for Paper (same window — no new tab). Chrome will show its permission bar here.</p>
  <iframe class="paper-mic-primer-iframe" id="paperMicPrimerFrame" title="Enable Paper microphone" allow="microphone" src="${embedSrc}"></iframe>
</div>`
      : '';
  return `<div class="paper-mic-radios" id="micRadios" role="radiogroup" aria-label="Microphone">
  <p class="paper-mic-rad-kicker">Microphone</p>
  <label class="paper-mic-rad-row">
    <input type="radio" name="paperMic" value="off" ${micOn ? '' : 'checked'} />
    <span>Tab or system sound only</span>
  </label>
  <label class="paper-mic-rad-row">
    <input type="radio" name="paperMic" value="on" ${micOn ? 'checked' : ''} />
    <span>Also include my microphone (mixed with tab or system sound)</span>
  </label>
  ${primer}
</div>`;
}

function renderSignIn(): void {
  clearCapturePoll();
  onCaptureSignal = undefined;
  const wrap = el(`
    <div class="paper-shell paper-shell--signin">
      <div class="paper-signin-logo" aria-label="${paperUiCopy.name}">${paperUiCopy.name}</div>
      <h1 class="paper-title">Continue with your account</h1>
      <p class="paper-lead">${paperUiCopy.tagline} Record this tab to capture the meeting, then get a transcript and summary in your workspace once you’re signed in.</p>
      <button type="button" class="paper-btn paper-btn--primary paper-signin-cta" id="openLogin">Continue in your browser</button>
    </div>
  `);
  getRoot().replaceChildren(wrap);
  wrap.querySelector('#openLogin')?.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.OPEN_EXTENSION_LOGIN });
  });
}

function bindModeTabs(wrap: HTMLElement): void {
  wrap.querySelectorAll('[data-switch]').forEach((b) => {
    b.addEventListener('click', async () => {
      const m = (b as HTMLElement).getAttribute('data-switch');
      if (!m) return;
      const mode = recordingModeSchema.parse(m);
      await setRecordingMode(mode);
      await render();
    });
  });
}

/**
 * `signedOut`: the session expired while a recording runs. Show the recording view (Stop needs no
 * session) with a sign-in prompt instead of the sign-in screen, which would hide Stop.
 */
async function renderReady(mode: RecordingMode, opts?: { signedOut?: boolean }): Promise<void> {
  clearCapturePoll();
  /* Avoid a previous mount's setTimeout(leave) mutating a detached #go; clear before replaceChildren. */
  clearCaptureFlowTimer();
  const signedOut = opts?.signedOut === true;
  const prefSession = signedOut ? null : await getSession();
  const participantEmailsSectionEnabled =
    prefSession?.accessToken != null
      ? await fetchExtensionParticipantEmailsEnabled(prefSession.accessToken, await getApiBaseUrl())
      : true;
  const includeMic = await getIncludeMicrophone();
  const extMicPrimed = await getExtMicPrimer();
  const ctaLabel = mode === 'video' ? 'Record this tab' : 'Record this tab (audio)';
  const recorderModeLabel = mode === 'video' ? 'Video + audio' : 'Audio only';
  const wrap = el(`
    <div class="paper-popup-layout">
      <div class="paper-popup-main">
        <header class="paper-cap-header paper-cap-header--ready" id="topHeader">
          <div class="paper-cap-brand" aria-label="Paper">Paper</div>
          <div class="paper-cap-header-actions">
            ${modeTabsHtml(mode)}
            <button type="button" class="paper-cap-iconbtn paper-cap-headclose" id="headClose" hidden title="Collapse to dock" aria-label="Collapse to dock">
              ${IC.x}
            </button>
          </div>
        </header>
        <section class="paper-cap-idle" id="idleView">
          <div class="paper-cap-stack">
            <h1 class="paper-title">Capture a meeting</h1>
            <div class="paper-title-field" id="paperTitleField">
              <label class="paper-label" for="recordingTitle">Title</label>
              <input
                class="paper-input"
                type="text"
                id="recordingTitle"
                name="recordingTitle"
                maxlength="512"
                placeholder="Leave empty to be auto-generated"
                spellcheck="true"
                autocomplete="off"
              />
            </div>
            <div class="paper-participants-section-wrap" id="participantSectionWrap" ${participantEmailsSectionEnabled ? '' : 'hidden'}>
            <div class="paper-title-field paper-participants-field">
              <label class="paper-label" for="participantEmailDraft">Participants</label>
              <p class="paper-cap-hint paper-participants-hint">Optional — teammate emails in this workspace (max ${MAX_RECORDING_PARTICIPANT_EMAILS}). They get one email when the AI summary is ready and appear under Shared with me.</p>
              <div class="paper-participants-add-row">
                <input
                  type="email"
                  class="paper-input paper-participants-input"
                  id="participantEmailDraft"
                  placeholder="colleague@company.com"
                  spellcheck="false"
                  autocomplete="off"
                />
                <button type="button" class="paper-btn paper-participants-add" id="participantAddBtn">Add</button>
              </div>
              <div class="paper-participants-chips" id="participantChips" aria-live="polite"></div>
            </div>
            </div>
            <div class="paper-cap-status" id="status" aria-live="polite"></div>
            ${micRadioGroupHtml(includeMic, extMicPrimed, micGrantEmbedUrl())}
            <button type="button" class="paper-cap-pill paper-cap-pill--primary" id="go">
              <span class="paper-cap-pill-ico">${mode === 'video' ? IC.videoCam : IC.audio}</span>
              <span>${ctaLabel}</span>
            </button>
            <button type="button" class="paper-cap-subtlebtn" id="capClose" data-paper-close title="Close">
              <span>Close</span>
            </button>
          </div>
        </section>
        <section class="paper-recorder-view" id="recordingView" hidden data-phase="recording" data-panel="full">
          <div class="paper-recorder-top">
            <div class="paper-recorder-live">
              <span class="paper-recorder-live-dot" aria-hidden="true"></span>
              <span class="paper-recorder-timer" id="recTimer">00:00</span>
            </div>
            <div class="paper-recorder-wave" aria-hidden="true">
              <span></span>
              <span></span>
              <span></span>
              <span></span>
              <span></span>
            </div>
            <button type="button" class="paper-recorder-menu" id="recMenu" title="Drag to move · tap to switch layout" aria-label="Drag to move or tap to switch layout" aria-pressed="false">
              ${IC.more}
            </button>
          </div>
          <div class="paper-recorder-stage">
            <button type="button" class="paper-recorder-stop" id="stop" title="Stop recording" aria-label="Stop recording"></button>
            <button type="button" class="paper-recorder-openbtn" id="openRecording" title="Open recording page" hidden>
              <span class="paper-recorder-openbtn-ico" aria-hidden="true">${IC.open}</span>
              <span class="paper-recorder-openbtn-label">Open recording</span>
            </button>
          </div>
          <div class="paper-recorder-meta">
            <span class="paper-recorder-meta-label" id="recModeLabel">${recorderModeLabel}</span>
            <span class="paper-recorder-date" id="recDate"></span>
          </div>
          <div class="paper-recorder-statusrail">
            <div class="paper-recorder-pill">
              <span class="paper-recorder-pill-label">State</span>
              <span class="paper-recorder-pill-value paper-recorder-pill-value--state" id="recStateRow">
                <span class="paper-recstate-spin" id="recStateSpin" hidden aria-hidden="true"></span>
                <span id="recState">Recording live</span>
              </span>
            </div>
            <div class="paper-recorder-pill">
              <span class="paper-recorder-pill-label">Capture</span>
              <span class="paper-recorder-pill-value" id="recProgress">Background capture active</span>
            </div>
          </div>
          <div id="recAuthNote" hidden>
            <p class="paper-cap-hint">Your Paper session expired. Sign in again so this recording can finish uploading.</p>
            <button type="button" class="paper-btn paper-btn--primary" id="recSignIn">Sign in again</button>
          </div>
        </section>
      </div>
      <button type="button" class="paper-dock" id="paperDock" hidden title="Drag to move · tap to expand" aria-label="Paper recording dock — drag to move, tap to expand">
        <span class="paper-dock-letter" aria-hidden="true">P</span>
        <span class="paper-dock-livedot" aria-hidden="true"></span>
      </button>
    </div>
  `);
  getRoot().replaceChildren(wrap);
  wireClose(wrap);

  const idleView = wrap.querySelector('#idleView') as HTMLElement;
  const recordingView = wrap.querySelector('#recordingView') as HTMLElement;
  const status = wrap.querySelector('#status') as HTMLElement;
  const stopBtn = wrap.querySelector('#stop') as HTMLButtonElement;
  const recStateSpin = wrap.querySelector('#recStateSpin') as HTMLElement;
  const titleInput = wrap.querySelector('#recordingTitle') as HTMLInputElement;
  const openRecordingBtn = wrap.querySelector('#openRecording') as HTMLButtonElement;
  const goBtn = wrap.querySelector('#go') as HTMLButtonElement;
  const recTimer = wrap.querySelector('#recTimer') as HTMLElement;
  const recDate = wrap.querySelector('#recDate') as HTMLElement;
  const recState = wrap.querySelector('#recState') as HTMLElement;
  const recProgress = wrap.querySelector('#recProgress') as HTMLElement;
  const recMenuBtn = wrap.querySelector('#recMenu') as HTMLButtonElement;
  const headCloseBtn = wrap.querySelector('#headClose') as HTMLButtonElement;
  const dock = wrap.querySelector('#paperDock') as HTMLButtonElement;
  const recAuthNote = wrap.querySelector('#recAuthNote') as HTMLElement;
  const root = getRoot();
  let activeRecordingUrl: string | undefined;
  let startInFlight = false;
  let stopInFlight = false;
  let collapsed = false;
  recDate.textContent = formatRecorderDate();
  recAuthNote.hidden = !signedOut;
  wrap.querySelector('#recSignIn')?.addEventListener('click', () => {
    void chrome.runtime.sendMessage({ type: PAPER_MESSAGE.OPEN_EXTENSION_LOGIN });
  });

  const participantChips = wrap.querySelector('#participantChips') as HTMLElement;
  const participantDraft = wrap.querySelector('#participantEmailDraft') as HTMLInputElement;
  const participantAddBtn = wrap.querySelector('#participantAddBtn') as HTMLButtonElement;
  const participantEmailsList: string[] = [];

  const renderParticipantChips = () => {
    participantChips.replaceChildren();
    const idleLocked = idleView.classList.contains('paper-cap-idle--locked');
    for (const email of participantEmailsList) {
      const chip = document.createElement('span');
      chip.className = 'paper-participant-chip';
      const label = document.createElement('span');
      label.className = 'paper-participant-chip-text';
      label.textContent = email;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'paper-participant-chip-remove';
      rm.dataset.email = email;
      rm.setAttribute('aria-label', `Remove ${email}`);
      rm.textContent = '×';
      rm.disabled = idleLocked;
      chip.append(label, rm);
      participantChips.appendChild(chip);
    }
  };

  const setIdleLocked = (locked: boolean) => {
    idleView.classList.toggle('paper-cap-idle--locked', locked);
    goBtn.disabled = locked;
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

  const syncRecMenuPressed = () => {
    const minimal = recordingView.dataset.panel === 'minimal';
    recMenuBtn.setAttribute('aria-pressed', minimal ? 'true' : 'false');
  };

  const hideOpenRecordingButton = () => {
    openRecordingBtn.hidden = true;
    openRecordingBtn.disabled = true;
  };

  const collapseToDock = () => {
    if (!root.classList.contains('paper--recording')) {
      return;
    }
    collapsed = true;
    dock.hidden = false;
    root.classList.add('paper--collapsed');
    setInPageDockMode(true);
  };

  const expandFromDock = () => {
    collapsed = false;
    dock.hidden = true;
    root.classList.remove('paper--collapsed');
    setInPageDockMode(false);
  };

  bindModeTabs(wrap);
  wrap.querySelectorAll<HTMLInputElement>('input[name="paperMic"]').forEach((rad) => {
    rad.addEventListener('change', async () => {
      const on = (wrap.querySelector('input[name="paperMic"]:checked') as HTMLInputElement | null)?.value === 'on';
      await setIncludeMicrophone(on);
    });
  });

  /**
   * The three-dot is a dual-purpose control: drag to move the popup, tap to toggle the
   * full/compact recording layout. `attachHostDragHandle` dispatches `paper-drag-click` only
   * when the pointer didn't move past the threshold, so taps and drags don't conflict.
   */
  attachHostDragHandle(recMenuBtn);
  recMenuBtn.addEventListener('paper-drag-click', () => {
    recordingView.dataset.panel = recordingView.dataset.panel === 'minimal' ? 'full' : 'minimal';
    syncRecMenuPressed();
  });
  syncRecMenuPressed();

  /** Dock circle: drag to reposition, tap to expand back to the recording panel. */
  attachHostDragHandle(dock);
  dock.addEventListener('paper-drag-click', () => {
    expandFromDock();
  });

  headCloseBtn.addEventListener('click', () => {
    collapseToDock();
  });

  openRecordingBtn.addEventListener('click', () => {
    if (!activeRecordingUrl) {
      return;
    }
    openUrlInNewTab(activeRecordingUrl);
  });

  const setStatus = (kind: 'info' | 'error', message: string) => {
    status.textContent = '';
    delete status.dataset.kind;
    if (!message.trim()) {
      return;
    }
    status.dataset.kind = kind;
    status.textContent = message;
  };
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
        message: 'That source has no audio. Pick a tab that is playing the meeting audio, or choose Chrome Tab with Share tab audio enabled.',
      };
    }
    if (
      raw.toLowerCase().includes('error starting tab capture') ||
      raw.toLowerCase().includes('tabcapture:')
    ) {
      return {
        kind: 'error',
        message:
          'Chrome refused tab capture. Switch to that tab so it is the active one, then click "Record this tab" again.',
      };
    }
    if (raw.toLowerCase().includes('a target tab is required')) {
      return {
        kind: 'error',
        message: 'No active tab detected. Switch to the tab you want to record and try again.',
      };
    }
    if (raw.toLowerCase().includes('extension manifest must request permission')) {
      return {
        kind: 'error',
        message: 'Permission missing. Reload the extension after the latest build, then try again.',
      };
    }
    if (raw.toLowerCase().includes('could not reach the paper api')) {
      return {
        kind: 'error',
        message: 'The Paper API is unreachable. Start the worker (e.g. `bun run dev` in apps/workers) and try again.',
      };
    }
    if (
      /Permission denied|Permission dismissed|NotAllowed|microphone is unavailable|mic is unavailable|NotReadableError/i.test(raw)
    ) {
      return {
        kind: 'error',
        message:
          'Microphone was blocked or unavailable. If the mic is on in Paper, use “Enable microphone” in the Microphone section, allow Chrome when it asks, then try Record again.',
      };
    }
    if (raw === 'Capture start was interrupted.') {
      return {
        kind: 'error',
        message:
          'Capture didn\'t complete. Open the service worker console at chrome://extensions → Paper → "service worker" to see the exact stage that failed, then try again.',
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
    if (!btn?.dataset.email || idleView.classList.contains('paper-cap-idle--locked')) {
      return;
    }
    const em = btn.dataset.email;
    const idx = participantEmailsList.indexOf(em);
    if (idx >= 0) {
      participantEmailsList.splice(idx, 1);
      renderParticipantChips();
    }
  });

  const ensureCapturePoll = () => {
    if (!capturePoll) {
      capturePoll = setInterval(() => {
        void syncCaptureState();
      }, 1_000);
    }
  };
  /** Recording runs in a different tab: say so (Stop still works from here). */
  const showRecordingElsewhere = (elsewhere: boolean) => {
    if (recordingView.dataset.phase === 'finishing') {
      return;
    }
    recState.textContent = elsewhere ? 'Recording in another tab' : 'Recording live';
    recProgress.textContent = elsewhere ? 'Stop it here or from that tab' : 'Background capture active';
  };
  const applyCaptureState = (startedAt?: number, recordingPageUrl?: string, opts?: { animate?: boolean }) => {
    const animate = opts?.animate === true;
    ensureCapturePoll();
    const alreadyShowing =
      !recordingView.hidden && root.classList.contains('paper--recording') && opts?.animate !== true;
    if (alreadyShowing) {
      activeRecordingUrl = recordingPageUrl ?? activeRecordingUrl;
      hideOpenRecordingButton();
      if (typeof startedAt === 'number') {
        recTimer.textContent = formatElapsed(startedAt);
      }
      recStateSpin.hidden = true;
      return;
    }
    clearCaptureFlowTimer();
    activeRecordingUrl = recordingPageUrl ?? activeRecordingUrl;
    hideOpenRecordingButton();
    recordingView.dataset.phase = 'recording';
    recordingView.dataset.panel = 'full';
    syncRecMenuPressed();
    setIdleLocked(true);
    headCloseBtn.hidden = false;
    recordingView.hidden = false;
    recordingView.classList.toggle('paper-recorder-animate-in', animate);
    recordingView.classList.toggle('paper-recorder-no-motion', !animate);
    root.classList.add('paper--recording');
    setInPageRecordingMode(true);
    stopBtn.disabled = false;
    recTimer.textContent = startedAt ? formatElapsed(startedAt) : '00:00';
    recState.textContent = 'Recording live';
    recStateSpin.hidden = true;
    recProgress.textContent = 'Background capture active';
    setStatus('info', '');
    if (animate) {
      const onEnd = (ev: AnimationEvent) => {
        if (ev.target !== recordingView) {
          return;
        }
        recordingView.classList.remove('paper-recorder-animate-in');
        recordingView.removeEventListener('animationend', onEnd);
      };
      recordingView.addEventListener('animationend', onEnd);
    } else {
      recordingView.classList.remove('paper-recorder-animate-in');
    }
  };
  const leaveCaptureState = () => {
    clearCaptureFlowTimer();
    clearCapturePoll();
    if (signedOut) {
      // Recording is over and there is no session: show the sign-in screen.
      void render();
      return;
    }
    if (collapsed) {
      expandFromDock();
    }
    activeRecordingUrl = undefined;
    hideOpenRecordingButton();
    recordingView.dataset.phase = 'recording';
    recordingView.dataset.panel = 'full';
    syncRecMenuPressed();
    setIdleLocked(false);
    headCloseBtn.hidden = true;
    recordingView.hidden = true;
    recordingView.classList.remove('paper-recorder-animate-in', 'paper-recorder-no-motion');
    root.classList.remove('paper--recording');
    setInPageRecordingMode(false);
    stopBtn.disabled = false;
    recTimer.textContent = '00:00';
    recState.textContent = 'Recording live';
    recStateSpin.hidden = true;
    recProgress.textContent = 'Background capture active';
    setGoCtaLabelText(ctaLabel);
    participantEmailsList.length = 0;
    participantDraft.value = '';
    renderParticipantChips();
  };
  const syncCaptureState = async (): Promise<boolean> => {
    try {
      const s = await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.GET_STATE });
      if (!s?.ok) {
        return false;
      }
      if (s.capturing && s.activeRecording?.recordingId) {
        const startedAt = typeof s.activeRecording.startedAt === 'number' ? s.activeRecording.startedAt : undefined;
        const recordingPageUrl =
          typeof s.activeRecording.recordingPageUrl === 'string' ? s.activeRecording.recordingPageUrl : undefined;
        applyCaptureState(startedAt, recordingPageUrl, { animate: false });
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
  stopBtn.addEventListener('click', async () => {
    clearCapturePoll();
    stopInFlight = true;
    recordingView.dataset.phase = 'finishing';
    stopBtn.disabled = true;
    recState.textContent = 'Wrapping up';
    recStateSpin.hidden = false;
    recProgress.textContent = 'Finishing upload';
    try {
      const r = (await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.STOP_CAPTURE })) as
        | { ok: true; finalized?: boolean; pendingParts?: number; discarded?: boolean }
        | { ok: false; error?: string }
        | undefined;
      stopInFlight = false;
      if (r && r.ok === false) {
        const out = normalizeCaptureError(r.error ?? 'Upload did not complete');
        recordingView.dataset.phase = 'recording';
        stopBtn.disabled = false;
        recStateSpin.hidden = true;
        setStatus(out.kind, out.message);
        return;
      }
      if (r && r.ok && r.discarded) {
        setStatus('info', 'This recording was deleted in Paper, so nothing more was uploaded.');
      } else if (r && r.ok && r.finalized === false) {
        setStatus(
          'info',
          `Recording saved on this computer. ${r.pendingParts ?? 0} part(s) are still uploading in the background and will finish automatically, even after a restart.`
        );
      } else {
        setStatus('info', 'Your recording is saved. Opening the recording page.');
      }
      recStateSpin.hidden = true;
      captureFlowTimer = setTimeout(() => {
        leaveCaptureState();
      }, 1400);
    } catch (e) {
      stopInFlight = false;
      const out = normalizeCaptureError(e);
      recordingView.dataset.phase = 'recording';
      stopBtn.disabled = false;
      recStateSpin.hidden = true;
      setStatus(out.kind, out.message);
    }
  });
  const start = async () => {
    if (startInFlight || root.classList.contains('paper--recording')) {
      return;
    }
    const wantMic = await getIncludeMicrophone();
    if (wantMic && !(await getExtMicPrimer())) {
      setStatus(
        'error',
        'Use “Enable microphone” in the Microphone section above, allow Chrome when it asks, then click Record again.'
      );
      return;
    }
    startInFlight = true;
    setStatus('info', '');
    setIdleLocked(true);
    setGoCtaLabelText('Starting recording...');
    clearCapturePoll();
    try {
      const r = await startCapturePort(
        mode,
        undefined,
        wantMic,
        titleInput.value,
        participantEmailsSectionEnabled ? [...participantEmailsList] : []
      );
      if (r?.ok) {
        applyCaptureState(undefined, undefined, { animate: true });
        await syncCaptureState();
      } else if (r?.code === PAPER_CAPTURE_ERROR.ALREADY_RECORDING) {
        // Another tab is recording: show it here (with Stop) instead of an idle Record button.
        if (!(await syncCaptureState())) {
          const out = normalizeCaptureError(r.error ?? r.code);
          setStatus(out.kind, out.message);
        }
      } else {
        const out = normalizeCaptureError(r?.code === PAPER_CAPTURE_ERROR.MIC_DENIED ? r.code : (r?.error ?? 'Failed to start capture'));
        leaveCaptureState();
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
      leaveCaptureState();
      setStatus(out.kind, out.message);
    } finally {
      startInFlight = false;
      if (!root.classList.contains('paper--recording')) {
        setIdleLocked(false);
        setGoCtaLabelText(ctaLabel);
      }
    }
  };
  wrap.querySelector('#go')?.addEventListener('click', () => {
    void start();
  });
  if (pendingStatus) {
    setStatus(pendingStatus.kind, pendingStatus.message);
    pendingStatus = undefined;
  }
  // Idle panels do not poll: the worker writes PAPER_CAPTURE_SIGNAL_KEY on every start/stop.
  onCaptureSignal = () => {
    if (!startInFlight && !stopInFlight) {
      void syncCaptureState();
    }
  };
  void syncCaptureState();
}

/** True when the worker reports a recording in progress (any tab). */
async function isCaptureActive(): Promise<boolean> {
  try {
    const s = (await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.GET_STATE })) as
      | { ok?: boolean; capturing?: boolean }
      | undefined;
    return s?.ok === true && s.capturing === true;
  } catch {
    return false;
  }
}

async function render(): Promise<void> {
  const session = await getSession();
  if (!session) {
    if (await isCaptureActive()) {
      await renderReady((await getRecordingMode()) ?? 'video', { signedOut: true });
      return;
    }
    renderSignIn();
    return;
  }
  if (session.workspaceId) {
    await setWorkspaceId(session.workspaceId);
  }
  let mode = await getRecordingMode();
  if (!mode) {
    await setRecordingMode('video');
    mode = 'video';
  }
  await renderReady(mode);
}

function watchSessionRerender(): void {
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return;
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') {
      return;
    }
    if (changes[PAPER_SESSION_KEY] || changes[PAPER_EXT_MIC_PRIMER_KEY]) {
      void render();
      return;
    }
    if (changes[PAPER_CAPTURE_SIGNAL_KEY]) {
      onCaptureSignal?.();
    }
  });
}

/** Entry for toolbar popup and for in-page `inpage.js` (same root id). */
export async function startPaperUi(): Promise<void> {
  watchSessionRerender();
  await render();
}
