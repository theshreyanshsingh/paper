/**
 * Card shown when the Paper icon is clicked on a tab without the full panel (not a meeting site).
 * While a recording runs it becomes a Stop card: the recorded tab may have navigated away from the
 * meeting, and this is then the only place left to stop it.
 *
 * Isolated like the panel (see `src/inpage/entry.ts`): a custom-element host reset with
 * `all: initial` and `!important` inline styles, a shadow root holding `popup.css`, and the bundled
 * font registered under a private family name.
 */
import styles from '../../app/popup/popup.css?inline';
import { doodleSvg } from '../lib/doodles';
import { HOST_BASE_STYLES } from '../lib/host-style';
import { PAPER_FONT_DATA_URL, PAPER_FONT_FAMILY } from '../lib/paper-font';

export const PAPER_NOTICE_HOST_ID = 'paper-extension-unsupported-host';
export const PAPER_NOTICE_HOST_TAG = 'paper-ext-notice';

export type TabNoticeArgs = {
  hostId: string;
  hostTag: string;
  /** The in-page panel's host id: removed so two Paper surfaces never stack. */
  panelHostId: string;
  hostStyles: Record<string, string>;
  css: string;
  fontFamily: string;
  fontDataUrl: string;
  icons: { brand: string; close: string; alert: string };
  recording: boolean;
  stopMessageType: string;
};

export function tabNoticeArgs(recording: boolean, panelHostId: string, stopMessageType: string): TabNoticeArgs {
  return {
    hostId: PAPER_NOTICE_HOST_ID,
    hostTag: PAPER_NOTICE_HOST_TAG,
    panelHostId,
    hostStyles: { ...HOST_BASE_STYLES, 'z-index': '2147483647' },
    css: styles,
    fontFamily: PAPER_FONT_FAMILY,
    fontDataUrl: PAPER_FONT_DATA_URL,
    icons: {
      brand: doodleSvg('transcript', { strokeWidth: 2.6 }),
      close: doodleSvg('x'),
      alert: doodleSvg('alert', { strokeWidth: 3.4 }),
    },
    recording,
    stopMessageType,
  };
}

/**
 * Injected with `chrome.scripting.executeScript({ func })`: serialized, so it must not reference
 * anything outside its own body (no imports, no module constants). Toggles the card.
 */
export function paperTabNotice(a: TabNoticeArgs): void {
  const existing = document.getElementById(a.hostId);
  if (existing) {
    existing.remove();
    return;
  }
  document.getElementById(a.panelHostId)?.remove();

  // Font: registered from bundled bytes (no fetch, so the page's CSP cannot block it).
  let hasFont = false;
  document.fonts.forEach((face) => {
    if (face.family.replace(/["']/g, '') === a.fontFamily) hasFont = true;
  });
  if (!hasFont) {
    try {
      const b64 = a.fontDataUrl.slice(a.fontDataUrl.indexOf(',') + 1);
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const face = new FontFace(a.fontFamily, bytes.buffer, { style: 'normal', weight: '300 700', display: 'swap' });
      void face
        .load()
        .then((loaded) => {
          document.fonts.add(loaded);
        })
        .catch(() => undefined);
    } catch {
      // System font fallback.
    }
  }

  const host = document.createElement(a.hostTag);
  host.id = a.hostId;
  host.style.cssText = 'all: initial !important';
  for (const [prop, value] of Object.entries(a.hostStyles)) {
    host.style.setProperty(prop, value, 'important');
  }
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = a.css;

  const root = document.createElement('div');
  root.className = 'paper paper--inpage';
  const sheet = document.createElement('div');
  sheet.className = 'paper-sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-labelledby', 'paperNoticeTitle');

  const head = document.createElement('header');
  head.className = 'paper-head';
  const brand = document.createElement('div');
  brand.className = 'paper-brand';
  brand.innerHTML = a.icons.brand;
  const brandName = document.createElement('span');
  brandName.textContent = 'Paper';
  brand.append(brandName);
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'paper-iconbtn';
  x.setAttribute('aria-label', 'Close');
  x.title = 'Close';
  x.innerHTML = a.icons.close;
  head.append(brand, x);

  const intro = document.createElement('div');
  intro.className = 'paper-intro';
  const title = document.createElement('h1');
  title.className = 'paper-h1';
  title.id = 'paperNoticeTitle';
  title.textContent = a.recording ? 'Paper is recording' : 'Open Paper on a meeting tab';
  const lead = document.createElement('p');
  lead.className = 'paper-lead';
  lead.textContent = a.recording
    ? 'A tab is still being recorded, even if the meeting is over.'
    : 'Paper records Google Meet, Microsoft Teams and Zoom calls in Chrome.';
  const hint = document.createElement('p');
  hint.className = 'paper-hint';
  hint.textContent = a.recording
    ? 'Stop it here, or from the Paper panel on the meeting tab.'
    : 'Switch to your meeting tab, then click the Paper icon in the toolbar again.';
  intro.append(title, lead, hint);

  const status = document.createElement('div');
  status.className = 'paper-status';
  status.setAttribute('aria-live', 'polite');
  const setStatus = (kind: 'info' | 'error', message: string): void => {
    status.replaceChildren();
    status.removeAttribute('role');
    if (!message) {
      delete status.dataset.kind;
      return;
    }
    status.dataset.kind = kind;
    if (kind === 'error') {
      status.setAttribute('role', 'alert');
      const icon = document.createElement('span');
      icon.innerHTML = a.icons.alert;
      if (icon.firstElementChild) status.append(icon.firstElementChild);
    }
    const text = document.createElement('span');
    text.textContent = message;
    status.append(text);
  };

  const close = document.createElement('button');
  close.type = 'button';
  close.className = a.recording ? 'paper-btn paper-btn--quiet paper-btn--block' : 'paper-btn paper-btn--strong paper-btn--block paper-btn--tall';
  close.textContent = 'Close';
  const dismiss = (): void => {
    host.remove();
  };
  close.addEventListener('click', dismiss);
  x.addEventListener('click', dismiss);
  shadow.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape') dismiss();
  });

  const buttons: HTMLElement[] = [close];
  if (a.recording) {
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.className = 'paper-btn paper-btn--strong paper-btn--block paper-btn--tall';
    stop.textContent = 'Stop recording';
    stop.addEventListener('click', () => {
      if (stop.disabled) return;
      stop.disabled = true;
      stop.setAttribute('aria-busy', 'true');
      stop.textContent = 'Stopping…';
      setStatus('info', 'Finishing the upload. On a slow connection this can take up to a minute.');
      chrome.runtime
        .sendMessage({ type: a.stopMessageType })
        .then(
          (
            r: { ok?: boolean; error?: string; finalized?: boolean; pendingParts?: number; discarded?: boolean } | undefined
          ) => {
            if (r?.ok) {
              title.textContent = r.discarded ? 'Recording deleted' : 'Recording saved';
              const n = r.pendingParts ?? 0;
              lead.textContent = r.discarded
                ? 'This recording was deleted in Paper, so nothing more was uploaded.'
                : r.finalized === false
                  ? `Saved on this computer. ${n} ${n === 1 ? 'part' : 'parts'} will finish uploading in the background.`
                  : 'Your recording is saved. The recording page opened in a new tab.';
              hint.textContent = '';
              hint.hidden = true;
              setStatus('info', '');
              stop.remove();
              close.className = 'paper-btn paper-btn--strong paper-btn--block paper-btn--tall';
              close.focus();
              return;
            }
            setStatus('error', r?.error || 'Could not stop the recording. Try again.');
            stop.disabled = false;
            stop.removeAttribute('aria-busy');
            stop.textContent = 'Stop recording';
          }
        )
        .catch((e: unknown) => {
          setStatus('error', e instanceof Error ? e.message : 'Could not stop the recording. Try again.');
          stop.disabled = false;
          stop.removeAttribute('aria-busy');
          stop.textContent = 'Stop recording';
        });
    });
    buttons.unshift(stop);
  }

  sheet.append(head, intro, status, ...buttons);
  root.append(sheet);
  shadow.append(style, root);
  document.documentElement.appendChild(host);
}
