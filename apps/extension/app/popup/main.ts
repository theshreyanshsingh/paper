import {
  PAPER_SESSION_KEY,
  paperUiCopy,
  recordingModeSchema,
  type RecordingMode,
} from '@paper/shared';
import { PAPER_MESSAGE } from '../../src/lib/messages';
import { PAPER_INPAGE_HOST_ID, PAPER_EXT_ROOT_ID } from '../../src/lib/inpage-ids';
import {
  getApiBaseUrl,
  getAppBaseUrl,
  getRecordingMode,
  getSession,
  setApiBaseUrl,
  setAppBaseUrl,
  setRecordingMode,
  setWorkspaceId,
} from '../../src/lib/storage';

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

function clearCapturePoll(): void {
  if (!capturePoll) {
    return;
  }
  clearInterval(capturePoll);
  capturePoll = undefined;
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

function startCapturePort(mode: RecordingMode, tabId?: number): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: 'paper-capture' });
    let settled = false;
    const cleanup = () => {
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(onDisconnect);
    };
    const finish = (result: { ok: boolean; error?: string }) => {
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
      const result = message as { ok?: boolean; error?: string };
      finish({ ok: result.ok === true, error: typeof result.error === 'string' ? result.error : undefined });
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

function modeTabsHtml(active: RecordingMode, context: 'choose' | 'ready'): string {
  const vCls = active === 'video' ? 'paper-cap-tab is-on' : 'paper-cap-tab';
  const aCls = active === 'audio' ? 'paper-cap-tab is-on' : 'paper-cap-tab';
  const d = context === 'choose' ? 'data-choose' : 'data-switch';
  return `
    <div class="paper-cap-tabs" role="tablist" aria-label="Capture type">
      <button type="button" class="${vCls}" role="tab" ${d}="video" aria-selected="${active === 'video'}" title="Video + audio (tab)">${IC.videoCam}</button>
      <button type="button" class="${aCls}" role="tab" ${d}="audio" aria-selected="${active === 'audio'}" title="Audio only">${IC.audio}</button>
    </div>`;
}

function renderSignIn(): void {
  clearCapturePoll();
  const wrap = el(`
    <div class="paper-shell">
      <p class="paper-kicker">Step 1 · ${paperUiCopy.name}</p>
      <h1 class="paper-title">Sign in</h1>
      <p class="paper-lead">Use the same login as the website (email code, Google, or GitHub). A new tab will open — complete sign-in there, then return here.</p>
      <button type="button" class="paper-btn" id="openLogin">Sign in in browser</button>
      <details class="paper-dev-details" style="margin-top:12px">
        <summary class="paper-hint" style="cursor:pointer">Advanced (local dev URLs)</summary>
        <div class="paper-field-stack" style="margin-top:8px">
          <label class="paper-label" for="base">App URL</label>
          <input class="paper-input" type="url" id="base" placeholder="http://localhost:3000" />
          <label class="paper-label" for="apiBase">API URL</label>
          <input class="paper-input" type="url" id="apiBase" placeholder="http://127.0.0.1:8787" />
        </div>
        <button type="button" class="paper-btn" id="saveBase" style="margin-top:8px">Save URLs</button>
      </details>
    </div>
  `);
  getRoot().replaceChildren(wrap);
  void (async () => {
    (wrap.querySelector('#base') as HTMLInputElement).value = await getAppBaseUrl();
    (wrap.querySelector('#apiBase') as HTMLInputElement).value = await getApiBaseUrl();
  })();
  wrap.querySelector('#openLogin')?.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.OPEN_EXTENSION_LOGIN });
  });
  wrap.querySelector('#saveBase')?.addEventListener('click', async () => {
    const u = (wrap.querySelector('#base') as HTMLInputElement).value.trim() || 'http://localhost:3000';
    const api = (wrap.querySelector('#apiBase') as HTMLInputElement).value.trim() || (await getApiBaseUrl());
    await setAppBaseUrl(u);
    await setApiBaseUrl(api);
  });
}

function bindModeTabs(wrap: HTMLElement, context: 'choose' | 'ready'): void {
  const attr = context === 'choose' ? 'data-choose' : 'data-switch';
  wrap.querySelectorAll(`[${attr}]`).forEach((b) => {
    b.addEventListener('click', async () => {
      const m = (b as HTMLElement).getAttribute(attr);
      if (!m) return;
      const mode = recordingModeSchema.parse(m);
      await setRecordingMode(mode);
      await render();
    });
  });
}

function renderChooseMode(): void {
  clearCapturePoll();
  const active: RecordingMode = 'video';
  const wrap = el(`
    <div class="paper-popup-layout">
      <div class="paper-popup-main">
        <header class="paper-cap-header">
          ${modeTabsHtml(active, 'choose')}
        </header>
        <div class="paper-cap-stack">
          <p class="paper-kicker">Step 2 · Capture</p>
          <h1 class="paper-title">Choose capture mode</h1>
          <p class="paper-cap-hint">Choose how ${paperUiCopy.name} captures the meeting.</p>
          <button type="button" class="paper-cap-pill" data-pick="video">
            <span class="paper-cap-pill-ico" aria-hidden="true">${IC.videoCam}</span>
            <span>Video + audio</span>
          </button>
          <button type="button" class="paper-cap-pill" data-pick="audio">
            <span class="paper-cap-pill-ico" aria-hidden="true">${IC.audio}</span>
            <span>Audio only</span>
          </button>
          <p class="paper-cap-status paper-cap-status--ok" id="st"></p>
          <p class="paper-cap-status paper-cap-status--err" id="er"></p>
          <button type="button" class="paper-cap-subtlebtn" id="capClose" data-paper-close title="Close">
            <span>Close</span>
          </button>
        </div>
      </div>
    </div>
  `);
  getRoot().replaceChildren(wrap);
  wireClose(wrap);
  wrap.querySelectorAll('[data-pick]').forEach((b) => {
    b.addEventListener('click', async () => {
      const p = (b as HTMLElement).getAttribute('data-pick');
      const mode = recordingModeSchema.parse(p);
      await setRecordingMode(mode);
      await render();
    });
  });
  bindModeTabs(wrap, 'choose');
}

function renderReady(mode: RecordingMode): void {
  clearCapturePoll();
  const hint =
    mode === 'video'
      ? 'Capture this tab right now, or pick a different one below.'
      : 'Capture audio from this tab right now, or pick a different one below.';
  const ctaLabel = mode === 'video' ? 'Record this tab' : 'Record this tab (audio)';
  const recorderModeLabel = mode === 'video' ? 'Video + audio' : 'Audio only';
  const wrap = el(`
    <div class="paper-popup-layout">
      <div class="paper-popup-main">
        <header class="paper-cap-header paper-cap-header--ready" id="topHeader">
          <div class="paper-cap-brand" aria-label="Paper">Paper</div>
          <div class="paper-cap-header-actions">
            ${modeTabsHtml(mode, 'ready')}
            <button type="button" class="paper-cap-iconbtn paper-cap-headclose" id="headClose" hidden title="Collapse to dock" aria-label="Collapse to dock">
              ${IC.x}
            </button>
          </div>
        </header>
        <section class="paper-cap-idle" id="idleView">
          <div class="paper-cap-stack">
            <h1 class="paper-title">Capture a meeting</h1>
            <p class="paper-cap-hint">${hint}</p>
            <div class="paper-source-list" id="sources"></div>
            <div class="paper-cap-status" id="status" aria-live="polite"></div>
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
            <button type="button" class="paper-recorder-openbtn" id="openRecording" title="Open recording page">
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
              <span class="paper-recorder-pill-value" id="recState">Recording live</span>
            </div>
            <div class="paper-recorder-pill">
              <span class="paper-recorder-pill-label">Capture</span>
              <span class="paper-recorder-pill-value" id="recProgress">Background capture active</span>
            </div>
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
  const sources = wrap.querySelector('#sources') as HTMLElement;
  const openRecordingBtn = wrap.querySelector('#openRecording') as HTMLButtonElement;
  const goBtn = wrap.querySelector('#go') as HTMLButtonElement;
  const recTimer = wrap.querySelector('#recTimer') as HTMLElement;
  const recDate = wrap.querySelector('#recDate') as HTMLElement;
  const recState = wrap.querySelector('#recState') as HTMLElement;
  const recProgress = wrap.querySelector('#recProgress') as HTMLElement;
  const recMenuBtn = wrap.querySelector('#recMenu') as HTMLButtonElement;
  const headCloseBtn = wrap.querySelector('#headClose') as HTMLButtonElement;
  const dock = wrap.querySelector('#paperDock') as HTMLButtonElement;
  const root = getRoot();
  let activeRecordingUrl: string | undefined;
  let finishTimeout: ReturnType<typeof setTimeout> | undefined;
  let startInFlight = false;
  let collapsed = false;
  recDate.textContent = formatRecorderDate();

  const setIdleLocked = (locked: boolean) => {
    idleView.classList.toggle('paper-cap-idle--locked', locked);
    goBtn.disabled = locked;
    wrap.querySelectorAll<HTMLButtonElement>('.paper-source-btn').forEach((b) => {
      b.disabled = locked;
    });
    wrap.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((b) => {
      b.disabled = locked;
    });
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
  };

  const expandFromDock = () => {
    collapsed = false;
    dock.hidden = true;
    root.classList.remove('paper--collapsed');
    setInPageDockMode(false);
  };

  bindModeTabs(wrap, 'ready');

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
    void chrome.tabs.create({ url: activeRecordingUrl });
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
    if (raw === 'Capture start was interrupted.') {
      return {
        kind: 'error',
        message:
          'Capture didn\'t complete. Open the service worker console at chrome://extensions → Paper → "service worker" to see the exact stage that failed, then try again.',
      };
    }
    return { kind: 'error', message: raw };
  };
  const applyCaptureState = (startedAt?: number, recordingPageUrl?: string, opts?: { animate?: boolean }) => {
    const animate = opts?.animate === true;
    const alreadyShowing =
      !recordingView.hidden && root.classList.contains('paper--recording') && opts?.animate !== true;
    if (alreadyShowing) {
      activeRecordingUrl = recordingPageUrl ?? activeRecordingUrl;
      openRecordingBtn.disabled = !activeRecordingUrl;
      if (typeof startedAt === 'number') {
        recTimer.textContent = formatElapsed(startedAt);
      }
      return;
    }
    if (finishTimeout) {
      clearTimeout(finishTimeout);
      finishTimeout = undefined;
    }
    activeRecordingUrl = recordingPageUrl ?? activeRecordingUrl;
    openRecordingBtn.disabled = !activeRecordingUrl;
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
    if (finishTimeout) {
      clearTimeout(finishTimeout);
      finishTimeout = undefined;
    }
    if (collapsed) {
      expandFromDock();
    }
    activeRecordingUrl = undefined;
    openRecordingBtn.disabled = true;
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
    recProgress.textContent = 'Background capture active';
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
        return true;
      }
      leaveCaptureState();
      return false;
    } catch {
      return false;
    }
  };
  stopBtn.addEventListener('click', async () => {
    clearCapturePoll();
    recordingView.dataset.phase = 'finishing';
    stopBtn.disabled = true;
    recState.textContent = 'Wrapping up';
    recProgress.textContent = 'Finishing upload';
    try {
      const r = (await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.STOP_CAPTURE })) as
        | { ok: true }
        | { ok: false; error?: string }
        | undefined;
      if (r && r.ok === false) {
        const out = normalizeCaptureError(r.error ?? 'Upload did not complete');
        recordingView.dataset.phase = 'recording';
        stopBtn.disabled = false;
        setStatus(out.kind, out.message);
        return;
      }
      setStatus('info', 'Your recording is saved. Opening the recording page.');
      finishTimeout = setTimeout(() => {
        leaveCaptureState();
      }, 1400);
    } catch (e) {
      const out = normalizeCaptureError(e);
      recordingView.dataset.phase = 'recording';
      stopBtn.disabled = false;
      setStatus(out.kind, out.message);
    }
  });
  const start = async (tabId?: number) => {
    if (startInFlight || root.classList.contains('paper--recording')) {
      return;
    }
    startInFlight = true;
    setStatus('info', '');
    setIdleLocked(true);
    goBtn.querySelector('span:last-child')!.textContent = 'Starting recording...';
    clearCapturePoll();
    try {
      const r = await startCapturePort(mode, tabId);
      if (r?.ok) {
        applyCaptureState(undefined, undefined, { animate: true });
        capturePoll = setInterval(() => {
          void syncCaptureState();
        }, 1_000);
        await syncCaptureState();
      } else {
        const out = normalizeCaptureError(r?.error ?? 'Failed to start capture');
        leaveCaptureState();
        setStatus(out.kind, out.message);
      }
    } catch (e) {
      const out = normalizeCaptureError(e);
      leaveCaptureState();
      setStatus(out.kind, out.message);
    } finally {
      startInFlight = false;
      if (!root.classList.contains('paper--recording')) {
        setIdleLocked(false);
        goBtn.querySelector('span:last-child')!.textContent = ctaLabel;
      }
    }
  };
  wrap.querySelector('#go')?.addEventListener('click', () => {
    void start();
  });
  void chrome.runtime.sendMessage({ type: PAPER_MESSAGE.GET_CAPTURE_SOURCES }).then((r) => {
    if (!r?.ok || !Array.isArray(r.sources) || r.sources.length < 1) {
      sources.innerHTML = '<p class="paper-cap-hint">No likely meeting tabs found. Use the native picker below.</p>';
      return;
    }
    sources.replaceChildren(
      ...r.sources.map((s: { id: number; title: string; url: string }) => {
        const b = el(`
          <button type="button" class="paper-source-btn">
            <span class="paper-source-title"></span>
            <span class="paper-source-url"></span>
          </button>
        `) as HTMLButtonElement;
        (b.querySelector('.paper-source-title') as HTMLElement).textContent = s.title;
        (b.querySelector('.paper-source-url') as HTMLElement).textContent = new URL(s.url).host;
        b.addEventListener('click', () => {
          void start(s.id);
        });
        return b;
      })
    );
  });
  void syncCaptureState().then((capturing) => {
    if (!capturing || capturePoll) {
      return;
    }
    capturePoll = setInterval(() => {
      void syncCaptureState();
    }, 1_000);
  });
}

async function render(): Promise<void> {
  const session = await getSession();
  if (!session) {
    renderSignIn();
    return;
  }
  if (session.workspaceId) {
    await setWorkspaceId(session.workspaceId);
  }
  const mode = await getRecordingMode();
  if (!mode) {
    renderChooseMode();
    return;
  }
  renderReady(mode);
}

function watchSessionRerender(): void {
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return;
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[PAPER_SESSION_KEY]) {
      void render();
    }
  });
}

/** Entry for toolbar popup and for in-page `inpage.js` (same root id). */
export async function startPaperUi(): Promise<void> {
  watchSessionRerender();
  await render();
}
