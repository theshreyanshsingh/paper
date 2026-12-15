/**
 * Single-file IIFE output (see `vite.inpage.config.ts`): no ESM `import` in the dist
 * bundle. Injects a fixed panel into the page DOM — not the Chrome toolbar popup, and
 * not a chrome-extension iframe (YouTube blocks those with frame-src CSP).
 *
 * Isolation from the host page:
 *   - the UI lives in a shadow root: page stylesheets cannot reach in, `popup.css` cannot leak out;
 *   - the host is a custom element (`<paper-ext-panel>`, so `div { … }` page rules never match it)
 *     whose inline style starts with `all: initial !important` and sets every property it needs with
 *     `!important` (inline important beats any page rule);
 *   - the font is registered from bundled bytes under a private family name (`paper-font.ts`).
 */
import styles from '../../app/popup/popup.css?inline';
import { inpageInitMarker, PAPER_INPAGE_HOST_ID, PAPER_EXT_ROOT_ID, PAPER_INPAGE_HOST_TAG } from '../lib/inpage-ids';
import { applyHostBaseStyle, setHostStyles } from '../lib/host-style';
import { ensurePaperFont } from '../lib/paper-font';
import { startPaperUi } from '../../app/popup/main';

/** Must match what the worker checks before toggling an existing panel (see `inpageInitMarker`). */
const INPAGE_INIT_VERSION = inpageInitMarker(chrome.runtime.getManifest().version);
type Win = Window & { __paperInpageInit?: string };

function installStyles(shadow: ShadowRoot): void {
  shadow.querySelectorAll('style[data-paper-ui], style[data-paper-font-face]').forEach((s) => s.remove());
  const st = document.createElement('style');
  st.setAttribute('data-paper-ui', '1');
  st.textContent = styles;
  shadow.prepend(st);
}

function buildHost(): HTMLElement {
  let host = document.getElementById(PAPER_INPAGE_HOST_ID) as HTMLElement | null;
  if (host) {
    const shadow = host.shadowRoot;
    const existingRoot = shadow?.getElementById(PAPER_EXT_ROOT_ID);
    // Reuse a host built by this version (same tag); an older build's `div` host is replaced.
    // Like a fresh host it starts hidden: the worker's toggle right after injection shows it.
    if (host.localName === PAPER_INPAGE_HOST_TAG && shadow && existingRoot) {
      applyHostBaseStyle(host);
      setHostStyles(host, { display: 'none' });
      installStyles(shadow);
      return host;
    }
    host.remove();
  }
  host = document.createElement(PAPER_INPAGE_HOST_TAG);
  host.id = PAPER_INPAGE_HOST_ID;
  host.setAttribute('data-paper-inpage', '1');
  applyHostBaseStyle(host);
  // Hidden until the worker's toggle shows it (same as before: inject, then toggle).
  setHostStyles(host, { display: 'none' });

  const shadow = host.attachShadow({ mode: 'open' });
  installStyles(shadow);

  const root = document.createElement('div');
  root.id = PAPER_EXT_ROOT_ID;
  root.className = 'paper paper--inpage';
  shadow.appendChild(root);
  document.documentElement.appendChild(host);
  return host;
}

function register(): void {
  const w = window as Win;
  const host = document.getElementById(PAPER_INPAGE_HOST_ID);
  const readyRoot = host?.shadowRoot?.getElementById(PAPER_EXT_ROOT_ID);
  if (w.__paperInpageInit === INPAGE_INIT_VERSION && readyRoot && host?.localName === PAPER_INPAGE_HOST_TAG) {
    return;
  }
  w.__paperInpageInit = INPAGE_INIT_VERSION;

  buildHost();
  void (async () => {
    // Text renders in the fallback stack until the font is in; never block the panel on it.
    void ensurePaperFont(document);
    await startPaperUi();
  })();
}

register();
