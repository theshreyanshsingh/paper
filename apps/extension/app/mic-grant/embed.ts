import { PAPER_EXT_MIC_PRIMER_KEY } from '@paper/shared';

const PAPER_MIC_EMBED_H = 'paper-mic-embed-h' as const;

const go = document.querySelector('#go') as HTMLButtonElement;
const ok = document.querySelector('#ok') as HTMLElement;
const err = document.querySelector('#err') as HTMLElement;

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
  err.style.display = 'none';
  err.textContent = '';
  ok.style.display = 'none';
  go.disabled = true;
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    s.getTracks().forEach((t) => t.stop());
    await chrome.storage.local.set({ [PAPER_EXT_MIC_PRIMER_KEY]: true });
    go.style.display = 'none';
    ok.style.display = 'block';
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    err.textContent = m.includes('NotAllowed') || /dismiss|denied|Permission/i.test(m)
      ? 'Blocked. Click the lock / site settings in the address bar and allow the microphone for this extension page, then try again.'
      : m;
    err.style.display = 'block';
  } finally {
    go.disabled = false;
    requestAnimationFrame(syncHeight);
  }
});
