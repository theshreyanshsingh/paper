import { PAPER_MESSAGE } from '../lib/messages';
import { PAPER_INPAGE_HOST_ID } from '../lib/inpage-ids';
import { getRecordingMode, setRecordingMode, setSession } from '../lib/storage';
import { sessionStateSchema, recordingModeSchema, type SessionState, type RecordingMode } from '@paper/shared';
import { getCaptureState, startCaptureWithMode, stopCapture } from './capture-state';

async function onInstalled(): Promise<void> {
  // eslint-disable-next-line no-console
  console.log('paper background: installed');
}

chrome.runtime.onInstalled.addListener(() => {
  void onInstalled();
});

/** In-page panel (not `action.default_popup` — avoids the Chrome toolbar “square” UI). */
chrome.action.onClicked.addListener((tab) => {
  if (tab.id == null) {
    return;
  }
  const tabId = tab.id;
  void (async () => {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['inpage.js'] });
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (hostId: string) => {
          const h = document.getElementById(hostId);
          if (h) {
            h.style.display = h.style.display === 'none' || h.style.display === '' ? 'block' : 'none';
          }
        },
        args: [PAPER_INPAGE_HOST_ID],
      });
    } catch {
      // Restricted / chrome:// pages, etc. — `activeTab` only grants for the one click.
    }
  })();
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (typeof message !== 'object' || message === null) {
    return false;
  }
  const m = message as { type?: string; mode?: string; session?: unknown };

  if (m.type === PAPER_MESSAGE.SET_SESSION) {
    void (async () => {
      const parsed = sessionStateSchema.safeParse(m.session);
      if (!parsed.success) {
        sendResponse({ ok: false, error: 'Invalid session' });
        return;
      }
      await setSession(parsed.data as SessionState);
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (m.type === PAPER_MESSAGE.SET_RECORDING_MODE) {
    void (async () => {
      const parsed = recordingModeSchema.safeParse(m.mode);
      if (parsed.success) {
        await setRecordingMode(parsed.data);
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (m.type === PAPER_MESSAGE.GET_STATE) {
    void getRecordingMode().then((mode) => {
      sendResponse({ ok: true, capturing: getCaptureState() === 'capturing', mode: mode ?? null });
    });
    return true;
  }

  if (m.type === PAPER_MESSAGE.START_CAPTURE) {
    void (async () => {
      try {
        const mode = (await getRecordingMode()) as RecordingMode | undefined;
        if (mode !== 'audio' && mode !== 'video') {
          sendResponse({ ok: false, error: 'Select audio or video in the popup first.' });
          return;
        }
        await startCaptureWithMode(mode);
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true;
  }

  if (m.type === PAPER_MESSAGE.STOP_CAPTURE) {
    stopCapture();
    sendResponse({ ok: true });
    return true;
  }

  return false;
});
