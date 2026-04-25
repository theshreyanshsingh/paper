import {
  PAPER_DEMO_MEETING_ID,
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
  getWorkspaceId,
  setApiBaseUrl,
  setAppBaseUrl,
  setRecordingMode,
  setSession,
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
  monitor: svg('<rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>'),
  camOff: svg(
    '<line x1="1" y1="1" x2="23" y2="23"/><path d="M16 16a2 2 0 0 1-1.1.5H4a2 2 0 0 1-2-2V6a2 2 0 0 1 1.1-1.8"/><path d="M21 3l-4 4"/><path d="M21 3v6a2 2 0 0 1-2 2h-1"/><path d="M10.3 3H5a2 2 0 0 0-2 2v5"/>'
  ),
  micOff: svg(
    '<line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.5"/><path d="M17 11.1A5 5 0 0 1 19 16v1a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-1a5 5 0 0 1 2-4"/><line x1="12" y1="19" x2="12" y2="23"/>'
  ),
  lock: svg('<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>'),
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

/** Left rail: transcript (matches landing “Live transcript” focus) + dev stream test. */
function transcriptRailHtml(): string {
  return `
    <aside class="paper-popup-rail" aria-label="Transcript">
      <p class="paper-rail-kicker">Transcript</p>
      <button type="button" class="paper-rail-test" id="transcriptTest">Test stream</button>
    </aside>`;
}

function wireTranscriptTest(wrap: HTMLElement, st: HTMLElement, er: HTMLElement): void {
  wrap.querySelector('#transcriptTest')?.addEventListener('click', () => {
    void runTestSse(st, er);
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
  const wrap = el(`
    <div class="paper-shell">
      <p class="paper-kicker">Step 1 · ${paperUiCopy.name}</p>
      <h1 class="paper-title">Connect your account</h1>
      <p class="paper-lead">Sign in to Paper in a tab, then set the API and workspace so capture can talk to your stack.</p>
      <div class="paper-row">
        <input class="paper-input" type="url" id="base" placeholder="http://localhost:3000" />
        <button type="button" class="paper-btn paper-btn--inline" id="saveBase">Save</button>
      </div>
      <p class="paper-hint">App URL (opens login)</p>
      <div class="paper-row" style="margin-top:0.5rem;flex-direction:column">
        <input class="paper-input" type="url" id="apiBase" placeholder="http://127.0.0.1:8787" />
        <input class="paper-input" type="text" id="wsId" placeholder="Workspace UUID" style="margin-top:0.35rem" />
      </div>
      <p class="paper-hint">Paper API (Wrangler) + workspace (seed: Personal)</p>
      <button type="button" class="paper-btn paper-btn--primary" id="openLogin">Open sign in</button>
      <button type="button" class="paper-btn" id="signedIn">I’m signed in — continue</button>
    </div>
  `);
  getRoot().replaceChildren(wrap);
  void (async () => {
    (wrap.querySelector('#base') as HTMLInputElement).value = await getAppBaseUrl();
    (wrap.querySelector('#apiBase') as HTMLInputElement).value = await getApiBaseUrl();
    (wrap.querySelector('#wsId') as HTMLInputElement).value = await getWorkspaceId();
  })();
  wrap.querySelector('#saveBase')?.addEventListener('click', async () => {
    const u = (wrap.querySelector('#base') as HTMLInputElement).value.trim() || 'http://localhost:3000';
    const api = (wrap.querySelector('#apiBase') as HTMLInputElement).value.trim() || (await getApiBaseUrl());
    const ws = (wrap.querySelector('#wsId') as HTMLInputElement).value.trim() || (await getWorkspaceId());
    await setAppBaseUrl(u);
    await setApiBaseUrl(api);
    await setWorkspaceId(ws);
  });
  wrap.querySelector('#openLogin')?.addEventListener('click', async () => {
    const base = await getAppBaseUrl();
    const login = new URL('/login', base.endsWith('/') ? base : base + '/').href;
    await chrome.tabs.create({ url: login });
  });
  wrap.querySelector('#signedIn')?.addEventListener('click', async () => {
    await setSession({ signedIn: true });
    await render();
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
      ${transcriptRailHtml()}
      <div class="paper-popup-main">
        <header class="paper-cap-header">
          ${modeTabsHtml(active, 'choose')}
          <button type="button" class="paper-cap-iconbtn" id="capClose" title="Close">${IC.x}</button>
        </header>
        <div class="paper-cap-stack">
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
  const st = wrap.querySelector('#st') as HTMLElement;
  const er = wrap.querySelector('#er') as HTMLElement;
  wireTranscriptTest(wrap, st, er);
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

async function runTestSse(stEl: HTMLElement, erEl: HTMLElement): Promise<void> {
  stEl.textContent = '';
  erEl.textContent = '';
  try {
    const api = (await getApiBaseUrl()).replace(/\/$/, '');
    const ws = await getWorkspaceId();
    const url = `${api}/v1/workspaces/${encodeURIComponent(ws)}/meetings/${PAPER_DEMO_MEETING_ID}/transcript/stream`;
    stEl.textContent = 'Connecting…';
    /** One-shot SSE from Workers closes the body; `EventSource` would fire `error` and looked like a failure. */
    const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) {
      erEl.textContent = `HTTP ${res.status} — is the API up? (\`bun\` / wrangler dev) and is D1 seeded (\`0002_seed_dev\`)?`;
      stEl.textContent = '';
      return;
    }
    const text = await res.text();
    const chunks: string[] = [];
    for (const line of text.split('\n')) {
      if (line.startsWith('data: ')) {
        chunks.push(line.slice(6));
      }
    }
    const last = chunks[chunks.length - 1];
    stEl.textContent = last
      ? last.length > 220
        ? `${last.slice(0, 220)}…`
        : last
      : 'No data lines (meeting/segments missing in D1?)';
    erEl.textContent = '';
  } catch (e) {
    stEl.textContent = '';
    erEl.textContent = String(e);
  }
}

function renderReady(mode: RecordingMode): void {
  const isVideo = mode === 'video';
  const camLabel = isVideo ? 'No camera' : 'Camera off';
  const micLabel = 'No microphone';
  const wrap = el(`
    <div class="paper-popup-layout">
      ${transcriptRailHtml()}
      <div class="paper-popup-main">
        <header class="paper-cap-header">
          ${modeTabsHtml(mode, 'ready')}
          <button type="button" class="paper-cap-iconbtn" id="capClose" title="Close">${IC.x}</button>
        </header>
        <div class="paper-cap-stack">
          <button type="button" class="paper-cap-pill" id="rowTab">
            <span class="paper-cap-pill-ico">${IC.monitor}</span>
            <span>This tab</span>
          </button>
          <div class="paper-cap-pill paper-cap-pill--state" id="rowCam" role="status">
            <span class="paper-cap-pill-ico paper-cap-pill-ico--warn">${IC.camOff}</span>
            <span>${camLabel}</span>
          </div>
          <div class="paper-cap-pill paper-cap-pill--state" id="rowMic" role="status">
            <span class="paper-cap-pill-ico paper-cap-pill-ico--warn">${IC.micOff}</span>
            <span>${micLabel}</span>
          </div>
          <button type="button" class="paper-cap-pill paper-cap-pill--primary" id="go">
            <span class="paper-cap-pill-ico">${IC.lock}</span>
            <span>Start capture</span>
          </button>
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
  wrap.querySelector('#rowTab')?.addEventListener('click', () => {
    st.textContent = 'Capture will use the active meeting tab when you start.';
    er.textContent = '';
  });
  wrap.querySelector('#go')?.addEventListener('click', async () => {
    st.textContent = '';
    er.textContent = '';
    try {
      const r = await chrome.runtime.sendMessage({ type: PAPER_MESSAGE.START_CAPTURE });
      if (r?.ok) {
        st.textContent = 'Capture started. Keep the meeting tab active.';
      } else {
        er.textContent = r?.error ?? 'Failed to start capture';
      }
    } catch (e) {
      er.textContent = String(e);
    }
  });
  wireTranscriptTest(wrap, st, er);
}

async function render(): Promise<void> {
  const session = await getSession();
  if (!session.signedIn) {
    renderSignIn();
    return;
  }
  const mode = await getRecordingMode();
  if (!mode) {
    renderChooseMode();
    return;
  }
  renderReady(mode);
}

/** Entry for toolbar popup and for in-page `inpage.js` (same root id). */
export async function startPaperUi(): Promise<void> {
  await render();
}
