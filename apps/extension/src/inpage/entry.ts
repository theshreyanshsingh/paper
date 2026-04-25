/**
 * Single-file IIFE output (see `vite.inpage.config.ts`): no ESM `import` in the dist
 * bundle. Injects a fixed panel into the page DOM — not the Chrome toolbar popup, and
 * not a chrome-extension iframe (YouTube blocks those with frame-src CSP).
 */
import styles from '../../app/popup/popup.css?inline';
import { PAPER_INPAGE_HOST_ID, PAPER_EXT_ROOT_ID } from '../lib/inpage-ids';
import { startPaperUi } from '../../app/popup/main';

type Win = Window & { __paperInpageInit?: boolean };

function buildHost(): HTMLElement {
  let host = document.getElementById(PAPER_INPAGE_HOST_ID) as HTMLElement | null;
  if (host) {
    return host;
  }
  host = document.createElement('div');
  host.id = PAPER_INPAGE_HOST_ID;
  host.setAttribute('data-paper-inpage', '1');
  host.className = 'paper-inpage-host';
  /** Compact floating panel: rounded Paper card, not a full-height raw side sheet. */
  host.style.cssText = [
    'position:fixed',
    'top:16px',
    'right:16px',
    'z-index:2147483640',
    'width:min(360px,calc(100vw - 32px))',
    'max-height:calc(100vh - 32px)',
    'border-radius:20px',
    'overflow:auto',
    'box-shadow:0 24px 70px rgba(0,0,0,0.16)',
    'background:#fff',
  ].join(';');

  const st = document.createElement('style');
  st.textContent = styles;
  host.appendChild(st);

  const root = document.createElement('div');
  root.id = PAPER_EXT_ROOT_ID;
  root.className = 'paper paper--inpage';
  host.appendChild(root);
  document.documentElement.appendChild(host);
  host.style.display = 'none';
  return host;
}

function register(): void {
  const w = window as Win;
  if (w.__paperInpageInit) {
    return;
  }
  w.__paperInpageInit = true;

  buildHost();
  void startPaperUi();
}

register();
