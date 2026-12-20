import { PAPER_CAPTURE_ERROR, PAPER_CAPTURE_SIGNAL_KEY, PAPER_MESSAGE } from '../lib/messages';
import { inpageInitMarker, PAPER_INPAGE_HOST_ID, PAPER_INPAGE_HOST_TAG } from '../lib/inpage-ids';
import { isInjectableUrl, isSupportedMeetingUrl, meetingCallKey } from '../lib/injectable-tab';
import {
  getAppBaseUrl,
  getAskToRecord,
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
  getLiveRecordingInfo,
  isCaptureStarting,
  listMeetingCandidates,
  listMeetingTabs,
  markCaptureMoment,
  onOffscreenRecordingEnded,
  refreshBadge,
  restoreCaptureState,
  resolveCaptureTab,
  resumePendingUploads,
  setCapturePaused,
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

/** Id the old "open Paper on a meeting tab" card used (before 1.2.1); removed when the panel opens. */
const LEGACY_NOTICE_HOST_ID = 'paper-extension-unsupported-host';

/**
 * Injected with `executeScript({ func })`, so self-contained. Shows or toggles the panel when a
 * live one from this build is already in the page and returns true; returns false when `inpage.js`
 * has to be injected first. Saves re-sending the whole panel script on every icon click.
 */
function panelVisibility(hostId: string, hostTag: string, marker: string, legacyId: string, mode: 'toggle' | 'show'): boolean {
  document.getElementById(legacyId)?.remove();
  const h = document.getElementById(hostId);
  const ready = (window as unknown as { __paperInpageInit?: string }).__paperInpageInit === marker;
  if (!h || !ready || h.localName !== hostTag || !h.shadowRoot) {
    return false;
  }
  const show = mode === 'show' || h.style.getPropertyValue('display') === 'none';
  // Important, like every inline style on the host: page rules cannot hide it.
  h.style.setProperty('display', show ? 'block' : 'none', 'important');
  return true;
}

/**
 * Show (or toggle) the Paper panel in a tab, on any website. False when the page cannot be
 * scripted (chrome:// pages, the Web Store, the PDF viewer) or the tab is gone.
 */
async function setPanelVisible(tabId: number, mode: 'toggle' | 'show'): Promise<boolean> {
  const args = [PAPER_INPAGE_HOST_ID, PAPER_INPAGE_HOST_TAG, inpageInitMarker(chrome.runtime.getManifest().version), LEGACY_NOTICE_HOST_ID] as const;
  try {
    const [quick] = await chrome.scripting.executeScript({ target: { tabId }, func: panelVisibility, args: [...args, mode] });
    if (quick?.result === true) {
      return true;
    }
    // A new panel starts hidden; show it once its script ran.
    await chrome.scripting.executeScript({ target: { tabId }, files: ['inpage.js'] });
    const [shown] = await chrome.scripting.executeScript({ target: { tabId }, func: panelVisibility, args: [...args, 'show'] });
    return shown?.result === true;
  } catch (e) {
    console.warn('paper bg: could not show the panel in this tab', e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** Show the in-page panel (after a start from a shortcut or from another tab's panel). */
async function showInPagePanel(tabId: number | undefined): Promise<void> {
  if (typeof tabId !== 'number') {
    return;
  }
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab || !isInjectableUrl(tab.url)) {
    return;
  }
  await setPanelVisible(tabId, 'show');
}

/** Paper as Chrome's toolbar popup (under the icon), for pages that cannot hold the in-page panel. */
const TOOLBAR_POPUP_PATH = 'app/popup/index.html?ui=popup';

/**
 * Per tab: the icon opens the toolbar popup on pages that cannot hold the panel (new tab, chrome://,
 * the Web Store), and fires `action.onClicked` (the in-page panel) everywhere else.
 */
async function setToolbarPopup(tabId: number, on: boolean): Promise<void> {
  await chrome.action.setPopup({ tabId, popup: on ? TOOLBAR_POPUP_PATH : '' }).catch(() => undefined);
}

/**
 * Open Paper right under the toolbar icon, on this tab: it explains where Record is, offers sign-in,
 * and while recording it has Stop. Only if Chrome cannot open it (Chrome before 127) the Paper window.
 */
async function openToolbarPopup(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id == null) {
    await openPaperWindow();
    return;
  }
  await setToolbarPopup(tab.id, true);
  try {
    await chrome.action.openPopup({ windowId: tab.windowId });
  } catch (e) {
    console.warn('paper bg: could not open the toolbar popup', e instanceof Error ? e.message : String(e));
    await openPaperWindow();
  }
}

// The popup follows each tab's page: set when it goes to a page without the panel, cleared on a website.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    void setToolbarPopup(tabId, !isInjectableUrl(changeInfo.url));
  }
});
chrome.tabs.onCreated.addListener((tab) => {
  const url = tab.pendingUrl ?? tab.url;
  if (tab.id != null && url) {
    void setToolbarPopup(tab.id, !isInjectableUrl(url));
  }
});

/** Tabs open when Paper is installed or updated: same rule as above. */
async function syncToolbarPopups(): Promise<void> {
  const tabs = await chrome.tabs.query({}).catch(() => [] as chrome.tabs.Tab[]);
  await Promise.all(tabs.map((t) => (t.id != null && t.url ? setToolbarPopup(t.id, !isInjectableUrl(t.url)) : undefined)));
}

/**
 * Paper in its own small window: the last resort when Chrome cannot open the toolbar popup. Reuses
 * an open Paper window instead of stacking a new one on every click.
 */
async function openPaperWindow(): Promise<void> {
  const url = chrome.runtime.getURL('app/popup/index.html');
  const open = await chrome.windows.getAll({ populate: true, windowTypes: ['popup'] }).catch(() => [] as chrome.windows.Window[]);
  const existing = open.find((w) => w.tabs?.some((t) => t.url?.startsWith(url)));
  if (existing?.id != null) {
    await chrome.windows.update(existing.id, { focused: true }).catch(() => undefined);
    return;
  }
  await chrome.windows
    .create({ url, type: 'popup', width: 400, height: 600 })
    .catch((e) => console.warn('paper bg: could not open the Paper window', e));
}

async function onInstalled(): Promise<void> {
  console.log('paper background: installed');
}

chrome.runtime.onInstalled.addListener(() => {
  void onInstalled();
  void syncToolbarPopups();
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

/**
 * In-page panel (not `action.default_popup` — avoids the Chrome toolbar “square” UI), on every
 * website: sign-in works anywhere, and on a tab that is not a call the panel says where Record is.
 * Pages that cannot hold it (also a PDF, found only by trying) get the toolbar popup, on the spot;
 * from then on the icon opens the popup there directly.
 */
chrome.action.onClicked.addListener((tab) => {
  if (tab.id == null) {
    return;
  }
  const tabId = tab.id;
  void (async () => {
    if (!isInjectableUrl(tab.url) || !(await setPanelVisible(tabId, 'toggle'))) {
      await openToolbarPopup(tab);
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

  if (m.type === PAPER_MESSAGE.LIST_MEETING_TABS) {
    void listMeetingTabs(sender.tab?.id)
      .then((tabs) => sendResponse({ ok: true, tabs }))
      .catch(() => sendResponse({ ok: true, tabs: [] }));
    return true;
  }

  if (m.type === PAPER_MESSAGE.FOCUS_TAB) {
    const tabId = (message as { tabId?: unknown }).tabId;
    if (typeof tabId !== 'number' || !Number.isInteger(tabId)) {
      sendResponse({ ok: false, error: 'No tab given.' });
      return false;
    }
    void (async () => {
      const tab = await chrome.tabs.get(tabId).catch(() => undefined);
      // Only meeting tabs: this is the panel's "switch to your call" button, nothing more.
      if (!tab || !isSupportedMeetingUrl(tab.url)) {
        sendResponse({ ok: false, error: 'That meeting tab was closed.' });
        return;
      }
      try {
        await chrome.tabs.update(tabId, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false, error: 'That meeting tab was closed.' });
      }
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
    })().then(async (mode) => {
      const currentState = getCaptureState();
      const ar = getActiveRecording();
      const capturedTabId = getCapturedSourceTabId();
      const senderTabId = sender.tab?.id;
      const liveInfo = getLiveRecordingInfo();
      sendResponse({
        ok: true,
        state: currentState,
        capturing: currentState === 'capturing',
        mode: mode ?? null,
        activeRecording: ar,
        paused: currentState === 'capturing' && liveInfo.paused,
        /** Recorded time (pauses excluded) when the recorder answered; null when unknown. */
        recordedMs: currentState === 'capturing' ? liveInfo.recordedMs : null,
        moments: currentState === 'capturing' ? liveInfo.moments : 0,
        shortcuts: await commandShortcuts(),
        /** false: the recording runs in another tab than the asking panel; null: unknown. */
        capturedHere:
          currentState === 'capturing' && capturedTabId != null && typeof senderTabId === 'number'
            ? senderTabId === capturedTabId
            : null,
      });
    });
    return true;
  }

  if (m.type === PAPER_MESSAGE.SET_PAUSED) {
    const pause = (message as { paused?: unknown }).paused === true;
    void setCapturePaused(pause).then(sendResponse);
    return true;
  }

  if (m.type === PAPER_MESSAGE.MARK_MOMENT) {
    void markCaptureMoment().then((r) => {
      if (r.ok) flashBadge('MARK');
      sendResponse(r);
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

/** The keyboard shortcuts as Chrome shows them (the user can change them at chrome://extensions/shortcuts). */
async function commandShortcuts(): Promise<Record<string, string>> {
  try {
    const all = await chrome.commands.getAll();
    const out: Record<string, string> = {};
    for (const c of all) {
      if (c.name && c.shortcut) out[c.name] = c.shortcut;
    }
    return out;
  } catch {
    return {};
  }
}

let badgeFlashTimer: ReturnType<typeof setTimeout> | undefined;

/** Show `text` on the toolbar badge for a moment (e.g. a marked moment), then the normal badge. */
function flashBadge(text: string): void {
  if (badgeFlashTimer) clearTimeout(badgeFlashTimer);
  void chrome.action.setBadgeText({ text }).catch(() => undefined);
  void chrome.action.setBadgeBackgroundColor({ color: '#1d4ed8' }).catch(() => undefined);
  badgeFlashTimer = setTimeout(() => {
    badgeFlashTimer = undefined;
    refreshBadge();
  }, 1_500);
}

/**
 * Keyboard shortcuts (manifest `commands`). A shortcut counts as invoking Paper on the active tab,
 * like a click on its icon, so it may start a tab capture there.
 */
chrome.commands.onCommand.addListener((command, tab) => {
  void handleCommand(command, tab).catch((e) => console.warn('paper bg: shortcut failed', command, e));
});

async function handleCommand(command: string, tab: chrome.tabs.Tab | undefined): Promise<void> {
  await syncCaptureStateWithOffscreen().catch(() => undefined);
  const capturing = getCaptureState() === 'capturing';
  if (command === 'pause-recording') {
    if (capturing) await setCapturePaused(!getLiveRecordingInfo().paused);
    return;
  }
  if (command === 'mark-moment') {
    if (capturing && (await markCaptureMoment()).ok) flashBadge('MARK');
    return;
  }
  if (command !== 'toggle-recording') {
    return;
  }
  if (capturing) {
    await stopCapture();
    return;
  }
  if (typeof tab?.id !== 'number' || isCaptureStarting()) {
    return;
  }
  const tabId = tab.id;
  if (!isSupportedMeetingUrl(tab.url)) {
    // Not a call: the panel (or the toolbar popup) says where Record is.
    if (!isInjectableUrl(tab.url) || !(await setPanelVisible(tabId, 'show'))) {
      await openToolbarPopup(tab);
    }
    return;
  }
  // The same as Record in the panel, with the choices made there last time.
  const mode = (await getRecordingMode()) ?? 'audio';
  const includeMicrophone = await getIncludeMicrophone();
  try {
    await withServiceWorkerHeartbeat(startCaptureWithMode(mode, tab as chrome.tabs.Tab & { id: number }, includeMicrophone));
  } catch (e) {
    // e.g. signed out or the microphone needs a permission: the panel shows what to do.
    console.warn('paper bg: start from shortcut failed', e instanceof Error ? e.message : String(e));
  }
  await showInPagePanel(tabId);
}

/**
 * "Record this meeting?": when a call starts making sound in a meeting tab (joined) and Paper is
 * not recording, the Paper icon shows REC? on that tab, once per call. Chrome only lets an
 * extension capture a tab after a click on its icon or its shortcut, so the badge is the prompt;
 * the panel opened from it starts with Record.
 */
const MEETING_PROMPTS_KEY = 'paperMeetingPrompts';
type MeetingPrompts = Record<string, string>;

async function readMeetingPrompts(): Promise<MeetingPrompts> {
  try {
    const raw = await chrome.storage.session.get(MEETING_PROMPTS_KEY);
    const v = raw[MEETING_PROMPTS_KEY] as unknown;
    return v && typeof v === 'object' ? (v as MeetingPrompts) : {};
  } catch {
    return {};
  }
}

async function writeMeetingPrompts(p: MeetingPrompts): Promise<void> {
  await chrome.storage.session.set({ [MEETING_PROMPTS_KEY]: p }).catch(() => undefined);
}

/** Drop the REC? badge of one tab (its call ended, or it was closed). */
async function clearMeetingPrompt(tabId: number, prompts?: MeetingPrompts): Promise<void> {
  const p = prompts ?? (await readMeetingPrompts());
  if (!(String(tabId) in p)) return;
  delete p[String(tabId)];
  await writeMeetingPrompts(p);
  // No text for the tab: it shows the global badge again.
  // `text: null` (documented) resets the tab to the global badge; the typings only allow strings.
  await chrome.action.setBadgeText({ tabId, text: null as unknown as string }).catch(() => undefined);
}

async function maybePromptToRecord(tabId: number, url: string | undefined): Promise<void> {
  const key = meetingCallKey(url);
  if (!key || !(await getAskToRecord())) return;
  await syncCaptureStateWithOffscreen().catch(() => undefined);
  if (getCaptureState() === 'capturing' || isCaptureStarting()) return;
  if (!(await getSession())) return;
  const prompts = await readMeetingPrompts();
  if (prompts[String(tabId)] === key) return;
  prompts[String(tabId)] = key;
  await writeMeetingPrompts(prompts);
  await chrome.action.setBadgeText({ tabId, text: 'REC?' }).catch(() => undefined);
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.audible === true) {
    void maybePromptToRecord(tabId, tab.url);
  } else if (changeInfo.url) {
    // Left the call (another call or page): its prompt no longer applies.
    void (async () => {
      const prompts = await readMeetingPrompts();
      const key = prompts[String(tabId)];
      if (key && meetingCallKey(changeInfo.url) !== key) await clearMeetingPrompt(tabId, prompts);
    })();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearMeetingPrompt(tabId);
});

/** A recording started: no tab needs the prompt any more (and the REC badge must show everywhere). */
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[PAPER_CAPTURE_SIGNAL_KEY]) return;
  const v = changes[PAPER_CAPTURE_SIGNAL_KEY].newValue as { capturing?: boolean } | undefined;
  if (!v?.capturing) return;
  void (async () => {
    const prompts = await readMeetingPrompts();
    for (const id of Object.keys(prompts)) {
      await clearMeetingPrompt(Number(id), prompts);
    }
  })();
});
