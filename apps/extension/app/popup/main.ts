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
  panel: svg(
    '<path d="M5 6.5A1.5 1.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5v7A1.5 1.5 0 0 1 17.5 15h-7l-3.5 3v-3H6.5A1.5 1.5 0 0 1 5 13.5z"/><path d="M14 8h2.5M12 11h4.5"/>'
  ),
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

function setInPageRecordingMode(enabled: boolean): void {
  const host = document.getElementById(PAPER_INPAGE_HOST_ID);
  if (!host) {
    return;
  }
  host.style.top = '16px';
  host.style.bottom = 'auto';
  host.style.width = enabled ? 'min(392px,calc(100vw - 24px))' : 'min(360px,calc(100vw - 32px))';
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
      ? 'Record video and audio for a meeting. Pick a meeting tab or window. In this mode, the screen will be recorded.'
      : 'Record audio for a meeting. Pick a meeting tab or window. In this mode, only the audio will be recorded.';
  const ctaLabel =
    mode === 'video' ? 'Pick a meeting tab or window' : 'Pick a meeting with audio';
  const recorderModeLabel = mode === 'video' ? 'Video + audio' : 'Audio only';
  const recorderBodyCopy =
    mode === 'video'
      ? 'Paper is capturing video and audio from the source you selected. You can keep moving across tabs while this stays live.'
      : 'Paper is capturing audio from the source you selected. You can keep moving across tabs while this stays live.';
  const wrap = el(`
    <div class="paper-popup-layout">
      <div class="paper-popup-main">
        <section class="paper-cap-idle" id="idleView">
          <header class="paper-cap-header paper-cap-header--ready">
            <div class="paper-cap-brand" aria-label="Paper">Paper</div>
            ${modeTabsHtml(mode, 'ready')}
          </header>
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
            <button type="button" class="paper-recorder-menu" id="recMenu" title="Switch recording layout" aria-label="Switch recording layout" aria-pressed="false">
              ${IC.more}
            </button>
          </div>
          <div class="paper-recorder-stage">
            <button type="button" class="paper-recorder-stop" id="stop" title="Stop recording" aria-label="Stop recording"></button>
            <div class="paper-recorder-actions">
              <button type="button" class="paper-recorder-action" id="hideRecorder" title="Hide recorder">
                <span class="paper-recorder-action-ico">${IC.panel}</span>
                <span class="paper-recorder-action-label">Hide</span>
              </button>
              <button type="button" class="paper-recorder-action" id="openRecording" title="Open recording page">
                <span class="paper-recorder-action-ico">${IC.open}</span>
                <span class="paper-recorder-action-label">Open</span>
              </button>
            </div>
          </div>
          <div class="paper-recorder-divider" aria-hidden="true"></div>
          <div class="paper-recorder-meta">
            <p class="paper-recorder-meta-label">Recording</p>
            <p class="paper-recorder-date" id="recDate"></p>
          </div>
          <div class="paper-recorder-note">
            <div class="paper-recorder-note-head">
              <h2 class="paper-recorder-note-title" id="recModeLabel">${recorderModeLabel}</h2>
              <p class="paper-recorder-note-copy" id="recBodyCopy">${recorderBodyCopy}</p>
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
          </div>
        </section>
      </div>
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
  const recTimer = wrap.querySelector('#recTimer') as HTMLElement;
  const recDate = wrap.querySelector('#recDate') as HTMLElement;
  const recState = wrap.querySelector('#recState') as HTMLElement;
  const recProgress = wrap.querySelector('#recProgress') as HTMLElement;
  const recBodyCopy = wrap.querySelector('#recBodyCopy') as HTMLElement;
  const recMenuBtn = wrap.querySelector('#recMenu') as HTMLButtonElement;
  const root = getRoot();
  let activeRecordingUrl: string | undefined;
  let finishTimeout: ReturnType<typeof setTimeout> | undefined;
  recDate.textContent = formatRecorderDate();

  const setIdleLocked = (locked: boolean) => {
    idleView.classList.toggle('paper-cap-idle--locked', locked);
    (wrap.querySelector('#go') as HTMLButtonElement).disabled = locked;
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
    recMenuBtn.title = minimal ? 'Show full recording panel' : 'Compact recording panel';
  };

  bindModeTabs(wrap, 'ready');
  recMenuBtn.addEventListener('click', () => {
    recordingView.dataset.panel = recordingView.dataset.panel === 'minimal' ? 'full' : 'minimal';
    syncRecMenuPressed();
  });
  syncRecMenuPressed();
  wrap.querySelector('#hideRecorder')?.addEventListener('click', hidePaperUi);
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
        message: 'That source does not include audio. Pick a tab or source with audio enabled.',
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
    recordingView.hidden = false;
    recordingView.classList.toggle('paper-recorder-animate-in', animate);
    recordingView.classList.toggle('paper-recorder-no-motion', !animate);
    root.classList.add('paper--recording');
    setInPageRecordingMode(true);
    stopBtn.disabled = false;
    recTimer.textContent = startedAt ? formatElapsed(startedAt) : '00:00';
    recState.textContent = 'Recording live';
    recProgress.textContent = 'Background capture active';
    recBodyCopy.textContent = recorderBodyCopy;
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
    activeRecordingUrl = undefined;
    openRecordingBtn.disabled = true;
    recordingView.dataset.phase = 'recording';
    recordingView.dataset.panel = 'full';
    syncRecMenuPressed();
    setIdleLocked(false);
    recordingView.hidden = true;
    recordingView.classList.remove('paper-recorder-animate-in', 'paper-recorder-no-motion');
    root.classList.remove('paper--recording');
    setInPageRecordingMode(false);
    stopBtn.disabled = false;
    recTimer.textContent = '00:00';
    recState.textContent = 'Recording live';
    recProgress.textContent = 'Background capture active';
    recBodyCopy.textContent = recorderBodyCopy;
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
    recBodyCopy.textContent = 'Paper is closing the capture and opening the recording page for the final processing state.';
    try {
      await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.STOP_CAPTURE });
      setStatus('info', 'Finishing upload in the background. The recording page is opening now.');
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
    setStatus('info', '');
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
