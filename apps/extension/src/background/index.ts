import { PAPER_MESSAGE } from '../lib/messages';
import { PAPER_INPAGE_HOST_ID } from '../lib/inpage-ids';
import { isInjectableUrl } from '../lib/injectable-tab';
import { getAppBaseUrl, getOauthState, getRecordingMode, setOauthState, setRecordingMode, setSession, setWorkspaceId } from '../lib/storage';
import {
  recordingModeSchema,
  paperExtensionExternalMessageSchema,
  type SessionState,
  type RecordingMode,
} from '@paper/shared';
import { getActiveRecording, getCaptureState, listMeetingCandidates, startCaptureWithMode, stopCapture } from './capture-state';

async function onInstalled(): Promise<void> {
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
    if (!isInjectableUrl(tab.url)) {
      void chrome.action.setBadgeText({ text: '!' });
      void chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' });
      // Rely on badge: notifications need iconUrl in MV3 types / packaging.
      setTimeout(() => {
        void chrome.action.setBadgeText({ text: '' });
      }, 3000);
      return;
    }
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

const DEFAULT_TRUSTED_APP_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'] as const;

function isTrustedAppOrigin(u: string | undefined): boolean {
  if (!u) {
    return false;
  }
  try {
    const o = new URL(u);
    return (DEFAULT_TRUSTED_APP_ORIGINS as readonly string[]).includes(o.origin);
  } catch {
    return false;
  }
}

chrome.runtime.onMessageExternal.addListener((message: unknown, sender, sendResponse) => {
  if (!isTrustedAppOrigin(sender.url)) {
    return false;
  }
  const parsed = paperExtensionExternalMessageSchema.safeParse(message);
  if (!parsed.success) {
    return false;
  }
  const m = parsed.data;
  if (m.event === 'error') {
    return false;
  }
  void (async () => {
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
  })();
  return true;
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (typeof message !== 'object' || message === null) {
    return false;
  }
  const m = message as { type?: string; mode?: string; tabId?: number };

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
    void getRecordingMode().then((mode) => {
      const ar = getActiveRecording();
      sendResponse({
        ok: true,
        capturing: getCaptureState() === 'capturing',
        mode: mode ?? null,
        activeRecording: ar,
      });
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
        const senderTabId = typeof sender.tab?.id === 'number' ? sender.tab.id : undefined;
        await startCaptureWithMode(
          mode,
          typeof m.tabId === 'number' ? { kind: 'tab', tabId: m.tabId } : undefined,
          senderTabId
        );
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true;
  }

  if (m.type === PAPER_MESSAGE.STOP_CAPTURE) {
    void stopCapture().then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  return false;
});
