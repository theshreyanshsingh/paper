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
  /** Full-height right sheet — not a small floating “popup square” in the page corner. */
  host.style.cssText = [
    'position:fixed',
    'inset:0 0 0 auto',
    'z-index:2147483640',
    'width:min(420px,100vw)',
    'height:100vh',
    'max-height:none',
    'border-radius:0',
    'overflow:auto',
    'box-shadow:-12px 0 40px rgba(0,0,0,0.12)',
    'border-left:1px solid rgba(0,0,0,0.08)',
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
