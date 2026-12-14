import { PAPER_CAPTURE_ERROR, PAPER_MESSAGE } from '../lib/messages';
import { PAPER_INPAGE_HOST_ID } from '../lib/inpage-ids';
import { isInjectableUrl, isSupportedMeetingUrl } from '../lib/injectable-tab';
import {
  getAppBaseUrl,
  getIncludeMicrophone,
  getSession,
  getOauthState,
  getRecordingMode,
  setOauthState,
  setRecordingMode,
  setSession,
  setWorkspaceId,
} from '../lib/storage';
import {
  recordingModeSchema,
  MAX_RECORDING_PARTICIPANT_EMAILS,
  paperExtensionExternalMessageSchema,
  type SessionState,
} from '@paper/shared';
import {
  ALREADY_RECORDING_MESSAGE,
  captureErrorCode,
  getActiveRecording,
  getCapturedSourceHost,
  getCapturedSourceTabId,
  getCaptureState,
  isCaptureStarting,
  listMeetingCandidates,
  onOffscreenRecordingEnded,
  refreshBadge,
  restoreCaptureState,
  resolveCaptureTab,
  resumePendingUploads,
  startCaptureWithMode,
  stopCapture,
  syncCaptureStateWithOffscreen,
} from './capture-state';
import { paperTabNotice, tabNoticeArgs } from './tab-notice';

// Service worker (re)started: restore capture state and resume any uploads left by a crash.
void restoreCaptureState();
void resumePendingUploads().catch((e) => console.warn('paper bg: resume on load failed', e));
chrome.runtime.onStartup.addListener(() => {
  void resumePendingUploads().catch((e) => console.warn('paper bg: resume on startup failed', e));
});

async function withServiceWorkerHeartbeat<T>(work: Promise<T>): Promise<T> {
  const heartbeat = setInterval(() => {
    void chrome.runtime.getPlatformInfo();
  }, 20_000);
  try {
    return await work;
  } finally {
    clearInterval(heartbeat);
  }
}

/** Show the in-page panel (a new `inpage.js` build starts hidden; this shows it). */
async function showInPagePanel(tabId: number | undefined): Promise<void> {
  if (typeof tabId !== 'number') {
    return;
  }
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab || !isInjectableUrl(tab.url)) {
    return;
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['inpage.js'] });
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (hostId: string) => {
        const h = document.getElementById(hostId);
        if (h) {
          // Important, like every inline style on the host: page rules cannot hide it.
          h.style.setProperty('display', 'block', 'important');
        }
      },
      args: [PAPER_INPAGE_HOST_ID],
    });
  } catch {
    // Ignore restricted or closed tabs.
  }
}

/**
 * Card for tabs where the full panel is not offered (see `tab-notice.ts`). While a recording runs
 * it is a Stop card.
 */
async function toggleUnsupportedTabPopup(tabId: number, recording = false): Promise<void> {
  console.log('paper bg: toggleUnsupportedTabPopup begin', { tabId, recording });
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: paperTabNotice,
      args: [tabNoticeArgs(recording, PAPER_INPAGE_HOST_ID, PAPER_MESSAGE.STOP_CAPTURE)],
    });
    console.log('paper bg: toggleUnsupportedTabPopup injected');
  } catch (err) {
    console.warn('paper bg: toggleUnsupportedTabPopup failed', err);
    if (recording) {
      // Restricted page (chrome://, Web Store): open the Paper UI in its own window so Stop is
      // still reachable.
      await chrome.windows
        .create({ url: chrome.runtime.getURL('app/popup/index.html'), type: 'popup', width: 400, height: 600 })
        .catch((e) => console.warn('paper bg: could not open Paper window', e));
      return;
    }
    void chrome.action.setBadgeText({ text: '!' });
    void chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' });
    setTimeout(() => {
      refreshBadge();
    }, 3000);
  }
}


async function onInstalled(): Promise<void> {
  console.log('paper background: installed');
}

chrome.runtime.onInstalled.addListener(() => {
  void onInstalled();
});

/**
 * Recording anchor tab: the captured tab (tab capture) or the tab used to anchor the desktop picker +
 * Web Speech injection. Closing this tab while recording finalizes uploads (same as explicit Stop).
 */
chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    await restoreCaptureState();
    if (getCaptureState() !== 'capturing') {
      return;
    }
    const sourceTabId = getCapturedSourceTabId();
    if (sourceTabId == null || tabId !== sourceTabId) {
      return;
    }
    console.log('paper bg: source tab closed, finalizing recording');
    await stopCapture();
  })().catch((e) => {
    console.error('paper bg: stopCapture after source tab close failed', e);
  });
});

/**
 * Tab capture follows a tab across navigations: once the recorded tab leaves the meeting site
 * (user typed a new URL after the call), stop instead of recording whatever it shows next.
 */
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  const url = changeInfo.url;
  if (!url) {
    return;
  }
  void (async () => {
    await restoreCaptureState();
    if (getCaptureState() !== 'capturing' || getCapturedSourceTabId() !== tabId) {
      return;
    }
    if (isSupportedMeetingUrl(url)) {
      return;
    }
    // Same site as when recording started (e.g. an in-app navigation on a meeting site we don't
    // list as supported): keep recording. Only leaving for another site stops it.
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      /* not a parseable URL: treat as leaving */
    }
    const startHost = getCapturedSourceHost();
    if (startHost && host === startHost) {
      return;
    }
    console.log('paper bg: recorded tab left the meeting site, finalizing recording', { tabId });
    await stopCapture();
  })().catch((e) => {
    console.error('paper bg: stopCapture after source tab navigation failed', e);
  });
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'paper-capture') {
    return;
  }

  let portOpen = true;
  port.onDisconnect.addListener(() => {
    portOpen = false;
    const lastError = chrome.runtime.lastError?.message;
    console.warn('paper bg: paper-capture port disconnected', { lastError });
  });

  const safePost = (payload: unknown): void => {
    if (!portOpen) {
      return;
    }
    try {
      port.postMessage(payload);
    } catch (err) {
      console.warn('paper bg: port.postMessage failed', err);
    }
  };

  port.onMessage.addListener((message: unknown) => {
    if (typeof message !== 'object' || message === null) {
      return;
    }
    const m = message as {
      type?: string;
      mode?: string;
      tabId?: number;
      includeMicrophone?: boolean;
      displayTitle?: string;
      participantEmails?: unknown;
    };
    if (m.type !== PAPER_MESSAGE.START_CAPTURE) {
      return;
    }
    const parsed = recordingModeSchema.safeParse(m.mode);
    if (!parsed.success) {
      safePost({ ok: false, error: 'Select audio or video in the popup first.' });
      return;
    }
    // Fast answers; startCaptureWithMode re-checks both (after syncing with the offscreen recorder).
    if (getCaptureState() === 'capturing') {
      safePost({ ok: false, error: ALREADY_RECORDING_MESSAGE, code: PAPER_CAPTURE_ERROR.ALREADY_RECORDING });
      return;
    }
    if (isCaptureStarting()) {
      safePost({
        ok: false,
        error: 'Paper is already starting a recording.',
        code: PAPER_CAPTURE_ERROR.ALREADY_STARTING,
      });
      return;
    }

    const senderTabId = typeof port.sender?.tab?.id === 'number' ? port.sender.tab.id : undefined;
    const requestedTabId = typeof m.tabId === 'number' ? m.tabId : undefined;
    const mode = parsed.data;
    const fromPortIncludeMic = m.includeMicrophone;
    const displayTitle = typeof m.displayTitle === 'string' ? m.displayTitle : undefined;
    const rawParticipants = m.participantEmails;
    const participantEmails = Array.isArray(rawParticipants)
      ? rawParticipants
          .filter((x): x is string => typeof x === 'string')
          .slice(0, MAX_RECORDING_PARTICIPANT_EMAILS)
      : [];

    /**
     * The tab capture stream id is NOT taken here: it expires seconds after it is issued, so
     * `startCaptureWithMode` takes it after the server round trip, right before the recorder
     * consumes it. (`tabCapture` needs the activeTab grant from the toolbar-icon click on that tab,
     * which lasts until the tab navigates; it does not need a fresh user gesture.)
     */
    void (async () => {
      try {
        const tab = await resolveCaptureTab(requestedTabId, senderTabId);
        const includeMicrophone =
          typeof fromPortIncludeMic === 'boolean'
            ? fromPortIncludeMic
            : await getIncludeMicrophone();
        await withServiceWorkerHeartbeat(
          startCaptureWithMode(mode, tab, includeMicrophone, displayTitle, participantEmails)
        );
        console.log('paper bg: startCaptureRequest ok');
        safePost({ ok: true });
        if (typeof requestedTabId === 'number' && requestedTabId !== senderTabId) {
          await showInPagePanel(requestedTabId);
        }
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error('paper bg: startCaptureRequest threw', errMsg);
        const code = captureErrorCode(error);
        safePost({ ok: false, error: errMsg, ...(code ? { code } : {}) });
      }
    })();
  });
});

/** In-page panel (not `action.default_popup` — avoids the Chrome toolbar “square” UI). */
chrome.action.onClicked.addListener((tab) => {
  if (tab.id == null) {
    return;
  }
  const tabId = tab.id;
  void (async () => {
    const url = tab.url;
    const injectable = isInjectableUrl(url);
    const supported = isSupportedMeetingUrl(url);
    console.log('paper bg: action click', { tabId, url, injectable, supported });
    if (!injectable || !supported) {
      await syncCaptureStateWithOffscreen().catch(() => undefined);
      await toggleUnsupportedTabPopup(tabId, getCaptureState() === 'capturing');
      return;
    }
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['inpage.js'] });
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (hostId: string) => {
          const h = document.getElementById(hostId);
          if (h) {
            const hidden = h.style.getPropertyValue('display') === 'none';
            h.style.setProperty('display', hidden ? 'block' : 'none', 'important');
          }
        },
        args: [PAPER_INPAGE_HOST_ID],
      });
    } catch {
      // Restricted / chrome:// pages, etc. — `activeTab` only grants for the one click.
    }
  })();
});

const PAPER_PRODUCTION_APP_ORIGIN = 'https://paper.nearzero.dev' as const;

function trustedDefaultAppOrigins(): readonly string[] {
  const allowLoopback = import.meta.env.VITE_ALLOW_LOOPBACK_APP_STORAGE === '1';
  if (import.meta.env.MODE === 'production' && !allowLoopback) {
    return [PAPER_PRODUCTION_APP_ORIGIN];
  }
  return [PAPER_PRODUCTION_APP_ORIGIN, 'http://localhost:3000', 'http://127.0.0.1:3000'];
}

async function isTrustedAppOrigin(u: string | undefined): Promise<boolean> {
  if (!u) {
    return false;
  }
  try {
    const o = new URL(u);
    if (trustedDefaultAppOrigins().includes(o.origin)) {
      return true;
    }
    const configured = new URL(await getAppBaseUrl());
    return o.origin === configured.origin;
  } catch {
    return false;
  }
}

chrome.runtime.onMessageExternal.addListener((message: unknown, sender, sendResponse) => {
  void (async () => {
    const senderOrigin = (sender as chrome.runtime.MessageSender & { origin?: string }).origin;
    if (!(await isTrustedAppOrigin(senderOrigin ?? sender.url))) {
      sendResponse({ ok: false, error: 'untrusted_origin' });
      return;
    }
    const parsed = paperExtensionExternalMessageSchema.safeParse(message);
    if (!parsed.success) {
      sendResponse({ ok: false, error: 'invalid_message' });
      return;
    }
    const m = parsed.data;
    if (m.event === 'error') {
      sendResponse({ ok: false, error: m.error });
      return;
    }
    const want = await getOauthState();
    if (want !== m.state) {
      sendResponse({ ok: false, error: 'state_mismatch' });
      return;
    }
    const { token, expiresAt, user, workspaceId } = m.payload;
    const session: SessionState = {
      accessToken: token,
      expiresAt,
      d1UserId: user.d1UserId,
      webUserId: user.id,
      workspaceId,
      email: user.email ?? undefined,
      name: user.name,
    };
    await setSession(session);
    await setWorkspaceId(workspaceId);
    await setOauthState(undefined);
    sendResponse({ ok: true });
  })().catch((error) => {
    sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
  });
  return true;
});

function isOffscreenSender(sender: chrome.runtime.MessageSender): boolean {
  return !!sender.url && sender.url.split(/[?#]/)[0] === chrome.runtime.getURL('offscreen.html');
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (typeof message !== 'object' || message === null) {
    return false;
  }
  const m = message as { type?: string; mode?: string; tabId?: number };

  // Offscreen recorder heartbeat: receiving it keeps this service worker alive while recording.
  if (m.type === 'PAPER_OFFSCREEN_KEEPALIVE') {
    sendResponse({ ok: true });
    return false;
  }

  // Offscreen uploader got a 401: hand it the current session token (user may have re-signed in).
  if (m.type === 'PAPER_GET_ACCESS_TOKEN') {
    // Only the offscreen recorder/uploader may ask for the session token.
    if (!isOffscreenSender(sender)) {
      sendResponse({ ok: false });
      return false;
    }
    void getSession().then((s) => sendResponse({ ok: true, token: s?.accessToken ?? null }));
    return true;
  }

  // Offscreen recorder finished (Stop, tab closed / navigated, track ended, deleted on server).
  if (m.type === 'PAPER_OFFSCREEN_RECORDING_ENDED') {
    if (!isOffscreenSender(sender)) {
      sendResponse({ ok: false });
      return false;
    }
    const ended = message as { recordingId?: unknown; discarded?: unknown };
    if (typeof ended.recordingId === 'string') {
      void onOffscreenRecordingEnded(ended.recordingId, ended.discarded === true).catch((e) =>
        console.warn('paper bg: handling recording end failed', e)
      );
    }
    sendResponse({ ok: true });
    return false;
  }

  if (m.type === PAPER_MESSAGE.OPEN_EXTENSION_LOGIN) {
    void (async () => {
      const nonce = crypto.randomUUID();
      await setOauthState(nonce);
      const app = await getAppBaseUrl();
      const appNorm = app.endsWith('/') ? app : `${app}/`;
      const id = chrome.runtime.id;
      const connect = `/extension/connect?state=${encodeURIComponent(nonce)}&extId=${encodeURIComponent(id)}`;
      const u = new URL('login', appNorm);
      u.searchParams.set('callbackUrl', connect);
      await chrome.tabs.create({ url: u.toString() });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (m.type === PAPER_MESSAGE.OPEN_URL_IN_NEW_TAB) {
    const url = (m as { url?: string }).url;
    if (typeof url !== 'string' || !url.trim()) {
      sendResponse({ ok: false, error: 'Missing url' });
      return true;
    }
    void chrome.tabs.create({ url: url.trim() });
    sendResponse({ ok: true });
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

  if (m.type === PAPER_MESSAGE.GET_CAPTURE_SOURCES) {
    void listMeetingCandidates()
      .then((sources) => {
        sendResponse({ ok: true, sources });
      })
      .catch((e) => {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
      });
    return true;
  }

  if (m.type === PAPER_MESSAGE.GET_STATE) {
    void (async () => {
      await syncCaptureStateWithOffscreen().catch(() => undefined);
      return getRecordingMode();
    })().then((mode) => {
      const currentState = getCaptureState();
      const ar = getActiveRecording();
      const capturedTabId = getCapturedSourceTabId();
      const senderTabId = sender.tab?.id;
      sendResponse({
        ok: true,
        state: currentState,
        capturing: currentState === 'capturing',
        mode: mode ?? null,
        activeRecording: ar,
        /** false: the recording runs in another tab than the asking panel; null: unknown. */
        capturedHere:
          currentState === 'capturing' && capturedTabId != null && typeof senderTabId === 'number'
            ? senderTabId === capturedTabId
            : null,
      });
    });
    return true;
  }

  if (m.type === PAPER_MESSAGE.STOP_CAPTURE) {
    void (async () => {
      try {
        const outcome = await stopCapture();
        sendResponse({ ok: true as const, ...outcome });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error('paper bg: STOP_CAPTURE failed', msg);
        sendResponse({ ok: false as const, error: msg });
      }
    })();
    return true;
  }

  return false;
});
