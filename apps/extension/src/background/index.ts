import { PAPER_MESSAGE } from '../lib/messages';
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
  type RecordingMode,
} from '@paper/shared';
import { chooseDesktopStreamId } from '../lib/desktop-pick';
import {
  getActiveRecording,
  getCapturedSourceTabId,
  getCaptureState,
  getTabStreamId,
  listMeetingCandidates,
  restoreCaptureState,
  resumePendingUploads,
  startCaptureWithMode,
  stopCapture,
  syncCaptureStateWithOffscreen,
} from './capture-state';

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

/**
 * Acquire a media streamId BEFORE any other awaits. This is the only call that depends on the
 * popup's user activation; if we wait on storage / fetch first, Chrome rejects with
 * "Error starting tab capture".
 *
 * Resolution order:
 *   1. If the user picked a candidate, use that tab (`requestedTabId`).
 *   2. Otherwise, default to the inpage panel's host tab (`senderTabId`) — the tab the user
 *      is already viewing. No picker is shown; recording starts immediately.
 *   3. Last-resort fallback: query the current window's active tab.
 *
 * If `tabCapture` is rejected (cross-origin frame, tab not capturable, activation drift, etc.),
 * we fall back to `chrome.desktopCapture.chooseDesktopMedia` with `targetTab` set — required by
 * MV3 service workers, otherwise Chrome rejects with
 * "A target tab is required when called from a service worker context."
 */
async function acquireStreamId(
  mode: RecordingMode,
  requestedTabId: number | undefined,
  senderTabId: number | undefined
): Promise<{ streamId: string; pickedKind: 'tab' | 'desktop'; pickedTabInfo?: chrome.tabs.Tab }> {
  const pickerSources: Array<'tab' | 'screen' | 'window' | 'audio'> =
    mode === 'audio' ? ['tab', 'audio'] : ['tab', 'screen', 'window', 'audio'];

  const tabIdToUse = requestedTabId ?? senderTabId;
  if (typeof tabIdToUse === 'number') {
    try {
      const streamId = await getTabStreamId(tabIdToUse);
      const tab = await chrome.tabs.get(tabIdToUse).catch(() => undefined);
      console.log('paper bg: tabCapture ok', { tabId: tabIdToUse });
      return { streamId, pickedKind: 'tab', pickedTabInfo: tab };
    } catch (err) {
      console.warn('paper bg: tabCapture failed, opening desktop picker', err);
      const focusTab = await chrome.tabs.get(tabIdToUse).catch(() => undefined);
      const streamId = await chooseDesktopStreamId(pickerSources, focusTab);
      return { streamId, pickedKind: 'desktop', pickedTabInfo: focusTab };
    }
  }

  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activeTab) {
    throw new Error(
      'Could not find an active tab to record. Switch to the tab you want to record and try again.'
    );
  }
  const streamId = await chooseDesktopStreamId(pickerSources, activeTab);
  return { streamId, pickedKind: 'desktop', pickedTabInfo: activeTab };
}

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
          h.style.display = 'block';
        }
      },
      args: [PAPER_INPAGE_HOST_ID],
    });
  } catch {
    // Ignore restricted or closed tabs.
  }
}

async function toggleUnsupportedTabPopup(tabId: number): Promise<void> {
  console.log('paper bg: toggleUnsupportedTabPopup begin', { tabId });
  try {
    const fontUrl = chrome.runtime.getURL('font/InstrumentSerif-Regular.woff2');
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (paperHostId: string, serifFontUrl: string) => {
        const hostId = 'paper-extension-unsupported-host';
        const existing = document.getElementById(hostId);
        if (existing) {
          existing.remove();
          return;
        }
        document.getElementById(paperHostId)?.remove();

        const FONT_FAMILY = 'Paper Instrument Serif Popup';
        const serifStack = `"${FONT_FAMILY}", "Instrument Serif", Georgia, "Times New Roman", serif`;
        if (!document.fonts.check(`1em "${FONT_FAMILY}"`)) {
          void fetch(serifFontUrl)
            .then((r) => r.arrayBuffer())
            .then((buffer) => {
              const face = new FontFace(FONT_FAMILY, buffer, {
                style: 'normal',
                weight: '400',
              });
              return face.load().then((loaded) => {
                document.fonts.add(loaded);
              });
            })
            .catch(() => undefined);
        }

        const host = document.createElement('div');
        host.id = hostId;
        Object.assign(host.style, {
          position: 'fixed',
          top: '16px',
          right: '16px',
          zIndex: '2147483647',
          width: 'min(360px, calc(100vw - 32px))',
          color: '#171717',
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        });

        const card = document.createElement('div');
        Object.assign(card.style, {
          boxSizing: 'border-box',
          border: '1px solid rgba(23,23,23,.12)',
          borderRadius: '20px',
          background: '#fff',
          padding: '22px',
          boxShadow: 'none',
        });

        const brand = document.createElement('div');
        brand.textContent = 'Paper';
        Object.assign(brand.style, {
          fontFamily: serifStack,
          fontSize: '32px',
          lineHeight: '1',
          fontWeight: '400',
          letterSpacing: '-.02em',
        });

        const title = document.createElement('div');
        title.textContent = 'Open Paper on a meeting tab';
        Object.assign(title.style, {
          marginTop: '18px',
          fontSize: '20px',
          lineHeight: '1.2',
          fontWeight: '700',
        });

        const body = document.createElement('p');
        body.textContent =
          'Paper works on Google Meet, Microsoft Teams, and Zoom meeting tabs in Chrome.';
        Object.assign(body.style, {
          margin: '10px 0 0',
          fontSize: '14px',
          lineHeight: '1.45',
          color: '#404040',
        });

        const help = document.createElement('p');
        help.textContent = 'Switch to your meeting tab, then click the Paper extension icon again.';
        Object.assign(help.style, {
          margin: '8px 0 0',
          fontSize: '13px',
          lineHeight: '1.45',
          color: '#737373',
        });

        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = 'Close';
        Object.assign(close.style, {
          marginTop: '18px',
          width: '100%',
          border: '0',
          borderRadius: '10px',
          background: '#171717',
          color: '#fff',
          padding: '10px 12px',
          font: 'inherit',
          fontSize: '14px',
          fontWeight: '600',
          cursor: 'pointer',
        });
        close.addEventListener('click', () => {
          host.remove();
        });

        card.append(brand, title, body, help, close);
        host.append(card);
        document.documentElement.appendChild(host);
      },
      args: [PAPER_INPAGE_HOST_ID, fontUrl],
    });
    console.log('paper bg: toggleUnsupportedTabPopup injected');
  } catch (err) {
    console.warn('paper bg: toggleUnsupportedTabPopup failed', err);
    void chrome.action.setBadgeText({ text: '!' });
    void chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' });
    setTimeout(() => {
      void chrome.action.setBadgeText({ text: '' });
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
     * IMPORTANT: do NOT await anything before `acquireStreamId`. Storage / fetch / offscreen
     * awaits between the message arrival and `chrome.tabCapture.getMediaStreamId` consume the
     * popup's user activation budget and Chrome rejects with "Error starting tab capture".
     */
    void (async () => {
      try {
        const acquired = await acquireStreamId(mode, requestedTabId, senderTabId);
        const includeMicrophone =
          typeof fromPortIncludeMic === 'boolean'
            ? fromPortIncludeMic
            : await getIncludeMicrophone();
        await withServiceWorkerHeartbeat(
          startCaptureWithMode(mode, acquired, includeMicrophone, displayTitle, participantEmails)
        );
        console.log('paper bg: startCaptureRequest ok');
        safePost({ ok: true });
        if (typeof requestedTabId === 'number' && requestedTabId !== senderTabId) {
          await showInPagePanel(requestedTabId);
        }
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error('paper bg: startCaptureRequest threw', errMsg);
        safePost({ ok: false, error: errMsg });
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
      await toggleUnsupportedTabPopup(tabId);
      return;
    }
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['inpage.js'] });
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (hostId: string) => {
          const h = document.getElementById(hostId);
          if (h) {
            h.style.display =
              h.style.display === 'none' || h.style.display === '' ? 'block' : 'none';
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
    if (!sender.url || sender.url.split(/[?#]/)[0] !== chrome.runtime.getURL('offscreen.html')) {
      sendResponse({ ok: false });
      return false;
    }
    void getSession().then((s) => sendResponse({ ok: true, token: s?.accessToken ?? null }));
    return true;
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
      sendResponse({
        ok: true,
        state: currentState,
        capturing: currentState === 'capturing',
        mode: mode ?? null,
        activeRecording: ar,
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
