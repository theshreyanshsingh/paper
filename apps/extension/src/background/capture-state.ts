import type { RecordingMode } from '@paper/shared';

type CaptureState = 'idle' | 'capturing';

let state: CaptureState = 'idle';
let currentStream: MediaStream | null = null;

export function getCaptureState(): CaptureState {
  return state;
}

function isMeetUrl(url: string | undefined): boolean {
  if (!url) return false;
  return /meet\.google\.com|\/zoom\.us|teams\.(microsoft|live)\.com/.test(url);
}

function revokeStream(): void {
  currentStream?.getTracks().forEach((t) => t.stop());
  currentStream = null;
}

/**
 * Start tab capture for the active or focused meeting tab. Strips prior stream.
 * R2 upload is handled by the worker pipeline; this only acquires a MediaStream.
 */
export async function startCaptureWithMode(mode: RecordingMode): Promise<void> {
  if (state === 'capturing') {
    revokeStream();
    state = 'idle';
  }
  const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
  let meet = tabs.find((t) => isMeetUrl(t.url));
  if (!meet) {
    const all = await chrome.tabs.query({});
    meet = all.find((t) => isMeetUrl(t.url));
  }
  if (!meet?.id) {
    throw new Error('No Google Meet, Zoom web, or Teams web tab in this profile.');
  }

  const tabId = meet.id;
  const captureOpts = { audio: true, video: mode === 'video', targetTabId: tabId };
  await new Promise<void>((resolve, reject) => {
    chrome.tabCapture.capture(
      captureOpts as Parameters<typeof chrome.tabCapture.capture>[0],
      (stream) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!stream) {
          reject(new Error('tabCapture: empty stream'));
          return;
        }
        revokeStream();
        currentStream = stream;
        state = 'capturing';
        // eslint-disable-next-line no-console
        console.log('paper: tab capture started', { mode, tabId: meet.id });
        resolve();
      }
    );
  });
}

export function stopCapture(): void {
  revokeStream();
  state = 'idle';
}
