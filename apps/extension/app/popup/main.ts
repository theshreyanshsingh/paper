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
  const el = document.getElementById(PAPER_EXT_ROOT_ID);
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
  audio: svg(
    '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/>'
  ),
};

function wireClose(wrap: HTMLElement): void {
  wrap.querySelector('#capClose')?.addEventListener('click', () => {
    const host = document.getElementById(PAPER_INPAGE_HOST_ID);
    if (host) {
      host.style.display = 'none';
      return;
    }
    window.close();
  });
}

function setInPageChipMode(enabled: boolean): void {
  const host = document.getElementById(PAPER_INPAGE_HOST_ID);
  if (!host) {
    return;
  }
  host.style.top = enabled ? 'auto' : '16px';
  host.style.bottom = enabled ? '16px' : 'auto';
  host.style.width = enabled ? 'min(260px,calc(100vw - 32px))' : 'min(360px,calc(100vw - 32px))';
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
  const wrap = el(`
    <div class="paper-shell">
      <p class="paper-kicker">Step 1 · ${paperUiCopy.name}</p>
      <h1 class="paper-title">Sign in</h1>
      <p class="paper-lead">Use the same login as the website (email code, Google, or GitHub). A new tab will open — complete sign-in there, then return here.</p>
      <button type="button" class="paper-btn paper-btn--primary" id="openLogin">Sign in in browser</button>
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
          <button type="button" class="paper-cap-subtlebtn" id="capClose" title="Close">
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
  const hint =
    mode === 'video'
      ? 'Record video and audio for a meeting. Pick a meeting tab or window. In this mode, the screen will be recorded.'
      : 'Record audio for a meeting. Pick a meeting tab or window. In this mode, only the audio will be recorded.';
  const ctaLabel =
    mode === 'video' ? 'Pick a meeting tab or window' : 'Pick a meeting with audio';
  const wrap = el(`
    <div class="paper-popup-layout">
      <div class="paper-popup-main">
        <header class="paper-cap-header paper-cap-header--ready">
          <div class="paper-cap-brand" aria-label="Paper" style="font-family:'Instrument Serif', Georgia, 'Times New Roman', serif; font-style:normal; font-weight:600; font-size:24px;">Paper</div>
          ${modeTabsHtml(mode, 'ready')}
        </header>
        <div class="paper-cap-stack">
          <h1 class="paper-title" style="font-family:'Instrument Sans', system-ui, sans-serif; font-weight:700;">Capture a meeting</h1>
          <p class="paper-cap-hint">${hint}</p>
          <div class="paper-source-list" id="sources"></div>
          <div class="paper-cap-status" id="status" aria-live="polite"></div>
          <button type="button" class="paper-cap-pill paper-cap-pill--primary" id="go">
            <span class="paper-cap-pill-ico">${mode === 'video' ? IC.videoCam : IC.audio}</span>
            <span>${ctaLabel}</span>
          </button>
          <button type="button" class="paper-cap-subtlebtn" id="capClose" title="Close">
            <span>Close</span>
          </button>
          <button type="button" class="paper-cap-pill" id="stop" style="display:none;margin-top:8px" title="Stop and upload">Stop &amp; finish</button>
        </div>
      </div>
    </div>
  `);
  getRoot().replaceChildren(wrap);
  wireClose(wrap);
  bindModeTabs(wrap, 'ready');

  const status = wrap.querySelector('#status') as HTMLElement;
  const stopBtn = wrap.querySelector('#stop') as HTMLButtonElement;
  const sources = wrap.querySelector('#sources') as HTMLElement;
  const root = getRoot();
  let poll: ReturnType<typeof setInterval> | undefined;
  const clearPoll = () => {
    if (poll) {
      clearInterval(poll);
      poll = undefined;
    }
  };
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
  stopBtn.addEventListener('click', async () => {
    setStatus('info', 'Stopping…');
    try {
      await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.STOP_CAPTURE });
      stopBtn.style.display = 'none';
      root.classList.remove('paper--recording-chip');
      setInPageChipMode(false);
      setStatus('info', 'Finishing upload in the background. The recording page is opening now.');
    } catch (e) {
      const out = normalizeCaptureError(e);
      setStatus(out.kind, out.message);
    }
  });
  const start = async (tabId?: number) => {
    setStatus('info', '');
    clearPoll();
    try {
      const r = await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.START_CAPTURE, tabId });
      if (r?.ok) {
        root.classList.add('paper--recording-chip');
        setInPageChipMode(true);
        stopBtn.style.display = 'block';
        setStatus('info', 'Recording…');
        poll = setInterval(async () => {
          const s = await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.GET_STATE });
          if (!s?.ok) {
            return;
          }
          if (s.capturing && s.activeRecording?.recordingId) {
            setStatus('info', 'Recording…');
          }
        }, 1_500);
      } else {
        const out = normalizeCaptureError(r?.error ?? 'Failed to start capture');
        setStatus(out.kind, out.message);
      }
    } catch (e) {
      const out = normalizeCaptureError(e);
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
