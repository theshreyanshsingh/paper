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
          <button type="button" class="paper-cap-iconbtn" id="capClose" title="Close">${IC.x}</button>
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
  const wrap = el(`
    <div class="paper-popup-layout">
      <div class="paper-popup-main">
        <header class="paper-cap-header">
          ${modeTabsHtml(mode, 'ready')}
          <button type="button" class="paper-cap-iconbtn" id="capClose" title="Close">${IC.x}</button>
        </header>
        <div class="paper-cap-stack">
          <p class="paper-kicker">Ready</p>
          <h1 class="paper-title">Capture this meeting</h1>
          <p class="paper-cap-hint">${mode === 'video' ? 'Pick a detected meeting tab, or choose another tab/window/screen. Video and audio upload in chunks.' : 'Pick a detected meeting tab, or choose another tab/window/screen. Audio uploads in chunks.'}</p>
          <div class="paper-source-list" id="sources"></div>
          <button type="button" class="paper-cap-pill paper-cap-pill--primary" id="go">
            <span class="paper-cap-pill-ico">${mode === 'video' ? IC.videoCam : IC.audio}</span>
            <span>Pick another tab/window/screen</span>
          </button>
          <button type="button" class="paper-cap-pill" id="stop" style="display:none;margin-top:8px" title="Stop and upload">Stop &amp; finish</button>
          <p class="paper-cap-status paper-cap-status--ok" id="st"></p>
          <p class="paper-cap-status paper-cap-status--err" id="er"></p>
        </div>
      </div>
    </div>
  `);
  getRoot().replaceChildren(wrap);
  wireClose(wrap);
  bindModeTabs(wrap, 'ready');

  const st = wrap.querySelector('#st') as HTMLElement;
  const er = wrap.querySelector('#er') as HTMLElement;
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
  stopBtn.addEventListener('click', async () => {
    st.textContent = 'Stopping…';
    er.textContent = '';
    try {
      await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.STOP_CAPTURE });
      stopBtn.style.display = 'none';
      root.classList.remove('paper--recording-chip');
      setInPageChipMode(false);
      st.textContent = 'Finishing upload in the background. The recording page is opening now.';
    } catch (e) {
      er.textContent = String(e);
    }
  });
  const start = async (tabId?: number) => {
    st.textContent = '';
    er.textContent = '';
    clearPoll();
    try {
      const r = await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.START_CAPTURE, tabId });
      if (r?.ok) {
        root.classList.add('paper--recording-chip');
        setInPageChipMode(true);
        stopBtn.style.display = 'block';
        st.textContent = 'Recording…';
        poll = setInterval(async () => {
          const s = await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.GET_STATE });
          if (!s?.ok) {
            return;
          }
          if (s.capturing && s.activeRecording?.recordingId) {
            st.textContent = 'Recording…';
          }
        }, 1_500);
      } else {
        er.textContent = r?.error ?? 'Failed to start capture';
      }
    } catch (e) {
      er.textContent = String(e);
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
