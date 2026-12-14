import { PAPER_EXT_MIC_PRIMER_KEY } from '@paper/shared';
import { ensurePaperFont } from '../../src/lib/paper-font';

const PAPER_MIC_EMBED_H = 'paper-mic-embed-h' as const;

const go = document.querySelector('#go') as HTMLButtonElement;
const ok = document.querySelector('#ok') as HTMLElement;
const err = document.querySelector('#err') as HTMLElement;

void ensurePaperFont(document);

function syncHeight() {
  const h = document.documentElement.scrollHeight;
  try {
    window.parent.postMessage({ type: PAPER_MIC_EMBED_H, h }, '*');
  } catch {
    // ignore
  }
}

if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => syncHeight()).observe(document.body);
}
requestAnimationFrame(syncHeight);

go.addEventListener('click', async () => {
  if (go.disabled) {
    return;
  }
  err.hidden = true;
  err.textContent = '';
  ok.hidden = true;
  go.disabled = true;
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    s.getTracks().forEach((t) => t.stop());
    await chrome.storage.local.set({ [PAPER_EXT_MIC_PRIMER_KEY]: true });
    go.hidden = true;
    ok.hidden = false;
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    err.textContent =
      m.includes('NotAllowed') || /dismiss|denied|Permission/i.test(m)
        ? 'Blocked. Click the lock / site settings icon in the address bar, allow the microphone, then try again.'
        : m;
    err.hidden = false;
  } finally {
    go.disabled = false;
    requestAnimationFrame(syncHeight);
  }
});
