/**
 * Single-file IIFE output (see `vite.inpage.config.ts`): no ESM `import` in the dist
 * bundle. Injects a fixed panel into the page DOM — not the Chrome toolbar popup, and
 * not a chrome-extension iframe (YouTube blocks those with frame-src CSP).
 */
import styles from '../../app/popup/popup.css?inline';
import { PAPER_INPAGE_HOST_ID, PAPER_EXT_ROOT_ID } from '../lib/inpage-ids';
import { startPaperUi } from '../../app/popup/main';

const INPAGE_INIT_VERSION = 'shadow-v6';
type Win = Window & { __paperInpageInit?: string };
const INPAGE_SERIF_FAMILY = 'Paper Instrument Serif';
const INPAGE_SERIF_FONT_PATH = 'font/InstrumentSerif-Regular.woff2';
let inpageSerifFontPromise: Promise<void> | null = null;

async function ensureInpageSerifFont(root: HTMLElement): Promise<void> {
  root.style.setProperty('--paper-font-serif', `"${INPAGE_SERIF_FAMILY}", Georgia, "Times New Roman", serif`);
  if (document.fonts.check(`1em "${INPAGE_SERIF_FAMILY}"`)) {
    return;
  }

  if (!inpageSerifFontPromise) {
    const fontUrl = chrome.runtime.getURL(INPAGE_SERIF_FONT_PATH);
    inpageSerifFontPromise = (async () => {
      const response = await fetch(fontUrl);
      if (!response.ok) {
        throw new Error(`Failed to load ${INPAGE_SERIF_FONT_PATH}: ${response.status}`);
      }
      const buffer = await response.arrayBuffer();
      const face = new FontFace(INPAGE_SERIF_FAMILY, buffer, {
        style: 'normal',
        weight: '400',
      });
      await face.load();
      document.fonts.add(face);
    })().catch((error) => {
      inpageSerifFontPromise = null;
      console.warn('paper: could not load in-page serif font', error);
    });
  }

  await inpageSerifFontPromise;
}

/**
 * Critical isolation styles for the host element.
 *
 * `all:initial` resets every property to its initial value, severing inheritance
 * from the host page. We additionally mark a few load-bearing properties as
 * `!important` so a hostile page rule like `div { transform: scale(0) !important; }`
 * cannot warp or hide the panel.
 *
 * Things INSIDE the shadow root are isolated by Shadow DOM itself — host page
 * stylesheets cannot reach them; rules in `popup.css` cannot leak out.
 */
const HOST_BASE_STYLE = [
  'all:initial',
  'display:block',
  'position:fixed',
  'top:16px',
  'right:16px',
  'z-index:2147483640 !important',
  'width:min(360px,calc(100vw - 32px))',
  'max-height:calc(100vh - 32px)',
  'border-radius:20px',
  'overflow:auto',
  /* Elevation is on `.paper-popup-layout` (and `.paper-dock` when collapsed); a host + inner `box-shadow` read as a double-stacked card. */
  'box-shadow:none !important',
  'background:#fff',
  'color:#171717',
  'font:13px/1.45 "Instrument Sans",system-ui,sans-serif !important',
  'text-align:left !important',
  'direction:ltr !important',
  'opacity:1 !important',
  'filter:none !important',
  'mix-blend-mode:normal !important',
  'transform:none !important',
  'isolation:isolate !important',
  'contain:layout style paint',
  'color-scheme:light !important',
  'pointer-events:auto !important',
  'box-sizing:border-box !important',
  'visibility:visible !important',
].join(';');

function buildHost(): HTMLElement {
  let host = document.getElementById(PAPER_INPAGE_HOST_ID) as HTMLElement | null;
  if (host) {
    host.style.cssText = HOST_BASE_STYLE;

    const shadow = host.shadowRoot;
    const existingRoot = shadow?.getElementById(PAPER_EXT_ROOT_ID);
    if (shadow && existingRoot) {
      shadow.querySelector('style[data-paper-font-face]')?.remove();
      const existingStyle = shadow.querySelector('style[data-paper-ui]');
      if (existingStyle) {
        existingStyle.textContent = styles;
      } else {
        const st = document.createElement('style');
        st.setAttribute('data-paper-ui', '1');
        st.textContent = styles;
        shadow.prepend(st);
      }
      return host;
    }

    host.remove();
  }
  host = document.createElement('div');
  host.id = PAPER_INPAGE_HOST_ID;
  host.setAttribute('data-paper-inpage', '1');
  host.className = 'paper-inpage-host';
  host.style.cssText = HOST_BASE_STYLE;

  const shadow = host.attachShadow({ mode: 'open' });
  const st = document.createElement('style');
  st.setAttribute('data-paper-ui', '1');
  st.textContent = styles;
  shadow.appendChild(st);

  const root = document.createElement('div');
  root.id = PAPER_EXT_ROOT_ID;
  root.className = 'paper paper--inpage';
  shadow.appendChild(root);
  document.documentElement.appendChild(host);
  host.style.display = 'none';
  return host;
}

function register(): void {
  const w = window as Win;
  const host = document.getElementById(PAPER_INPAGE_HOST_ID);
  const readyRoot = host?.shadowRoot?.getElementById(PAPER_EXT_ROOT_ID);
  if (w.__paperInpageInit === INPAGE_INIT_VERSION && readyRoot) {
    return;
  }
  w.__paperInpageInit = INPAGE_INIT_VERSION;

  const nextHost = buildHost();
  const shadow = nextHost.shadowRoot;
  const root = shadow?.getElementById(PAPER_EXT_ROOT_ID);
  void (async () => {
    if (root instanceof HTMLElement) {
      await ensureInpageSerifFont(root);
    }
    await startPaperUi();
  })();
}

register();
