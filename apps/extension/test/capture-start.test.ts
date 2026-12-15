import { beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { PAPER_SESSION_KEY } from '@paper/shared';
import { PAPER_CAPTURE_ERROR } from '../src/lib/messages';
import { NOT_A_MEETING_TAB_MESSAGE } from '../src/lib/injectable-tab';

/**
 * `startCaptureWithMode` against a stubbed `chrome` and `fetch`: checks the tab capture stream id
 * is taken only after the server round trip (it expires within seconds), right before the
 * offscreen recorder gets it, and that concurrent starts are refused.
 */

type Msg = { type?: string; target?: string; streamId?: string };

const events: string[] = [];
let tabCaptureError: string | null = null;
let offscreenStartResponse: { ok: boolean; error?: string } = { ok: true };
let startMessage: Msg | null = null;
let releaseStartFetch: (() => void) | null = null;
let holdStartFetch = false;
let nextRecordingId = 'rec-1';
let releaseStop: (() => void) | null = null;
let holdStop = false;
const local: Record<string, unknown> = {};
const session: Record<string, unknown> = {};

const tabs: Record<number, { id: number; url: string; title: string; active?: boolean; audible?: boolean }> = {
  7: { id: 7, url: 'https://meet.google.com/abc-defg-hij', title: 'Standup' },
  9: { id: 9, url: 'https://teams.microsoft.com/l/meetup-join/x', title: 'Teams call', active: true },
  11: { id: 11, url: 'https://docs.example.com/notes', title: 'Notes' },
  12: { id: 12, url: 'https://meet.google.com/landing', title: '' },
  13: { id: 13, url: 'https://app.zoom.us/wc/123456789/join', title: 'Zoom call', audible: true },
};

function area(store: Record<string, unknown>) {
  return {
    get: async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, store[k]]));
    },
    set: async (items: Record<string, unknown>) => {
      Object.assign(store, items);
    },
    remove: async (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k];
    },
  };
}

const chromeStub = {
  runtime: {
    lastError: undefined as { message: string } | undefined,
    getURL: (p: string) => `chrome-extension://test/${p}`,
    sendMessage: async (msg: Msg) => {
      events.push(`message:${msg.type}`);
      if (msg.type === 'PAPER_OFFSCREEN_STATUS') {
        return { ok: true, recording: false, recordingId: null, startedAt: null, uploading: false };
      }
      if (msg.type === 'PAPER_OFFSCREEN_START_RECORDING') {
        startMessage = msg;
        return offscreenStartResponse;
      }
      if (msg.type === 'PAPER_OFFSCREEN_STOP_RECORDING') {
        // A stop waits for the last parts to upload: let a test hold it open.
        if (holdStop) {
          await new Promise<void>((resolve) => {
            releaseStop = resolve;
          });
        }
        return { ok: true, finalized: true, pendingParts: 0 };
      }
      return undefined;
    },
  },
  offscreen: {
    hasDocument: async () => true,
    createDocument: async () => undefined,
    Reason: { USER_MEDIA: 'USER_MEDIA', AUDIO_PLAYBACK: 'AUDIO_PLAYBACK' },
  },
  storage: { local: area(local), session: area(session) },
  action: {
    setBadgeText: async () => undefined,
    setBadgeBackgroundColor: async () => undefined,
    setTitle: async () => undefined,
  },
  tabCapture: {
    getMediaStreamId: (opts: { targetTabId: number }, cb: (id?: string) => void) => {
      events.push(`tabCapture:${opts.targetTabId}`);
      if (tabCaptureError) {
        chromeStub.runtime.lastError = { message: tabCaptureError };
        cb(undefined);
        chromeStub.runtime.lastError = undefined;
        return;
      }
      cb(`stream-for-${opts.targetTabId}`);
    },
  },
  tabs: {
    get: async (id: number) => {
      const t = tabs[id];
      if (!t) throw new Error(`No tab with id: ${id}`);
      return t;
    },
    query: async (q?: { active?: boolean }) => Object.values(tabs).filter((t) => !q?.active || t.active),
    create: async () => undefined,
  },
};

let mod: typeof import('../src/background/capture-state');

beforeAll(async () => {
  // The worker logs every step; keep the test output readable.
  console.log = () => undefined;
  console.error = () => undefined;
  (globalThis as unknown as { chrome: unknown }).chrome = chromeStub;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    const path = new URL(url).pathname;
    events.push(`fetch:${path.split('/').pop()}`);
    if (path.endsWith('/recordings/start')) {
      if (holdStartFetch) {
        await new Promise<void>((resolve) => {
          releaseStartFetch = resolve;
        });
      }
      return new Response(JSON.stringify({ recordingId: nextRecordingId, recordingPageUrl: `https://paper.test/r/${nextRecordingId}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  mod = await import('../src/background/capture-state');
});

beforeEach(() => {
  events.length = 0;
  tabCaptureError = null;
  offscreenStartResponse = { ok: true };
  startMessage = null;
  holdStartFetch = false;
  nextRecordingId = 'rec-1';
  holdStop = false;
  releaseStop = null;
  local[PAPER_SESSION_KEY] = {
    accessToken: 'test-token',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    d1UserId: 'u1',
    webUserId: 'w1',
    workspaceId: 'ws1',
  };
});

describe('startCaptureWithMode', () => {
  test('takes the stream id after the server round trip, right before the offscreen start', async () => {
    const tab = await mod.resolveCaptureTab(undefined, 7);
    await mod.startCaptureWithMode('audio', tab, false, 'Weekly', []);
    const start = events.indexOf('fetch:start');
    const capture = events.indexOf('tabCapture:7');
    const offscreen = events.indexOf('message:PAPER_OFFSCREEN_START_RECORDING');
    expect(start).toBeGreaterThanOrEqual(0);
    expect(capture).toBeGreaterThan(start);
    expect(offscreen).toBe(capture + 1);
    expect(startMessage?.streamId).toBe('stream-for-7');
    expect(mod.getCaptureState()).toBe('capturing');
    expect(mod.getCapturedSourceTabId()).toBe(7);
  });

  test('refuses a second start while one is in progress', async () => {
    holdStartFetch = true;
    const tab = await mod.resolveCaptureTab(7, undefined);
    const first = mod.startCaptureWithMode('video', tab, false);
    expect(mod.isCaptureStarting()).toBe(true);
    let code: string | undefined;
    try {
      await mod.startCaptureWithMode('video', tab, false);
    } catch (e) {
      code = mod.captureErrorCode(e);
    }
    expect(code).toBe(PAPER_CAPTURE_ERROR.ALREADY_STARTING);
    // Let the first start reach the server call, then finish.
    while (!releaseStartFetch) await new Promise((r) => setTimeout(r, 1));
    releaseStartFetch();
    releaseStartFetch = null;
    await first;
    expect(mod.isCaptureStarting()).toBe(false);
    expect(events.filter((e) => e === 'fetch:start').length).toBe(1);
  });

  test('aborts the server recording when tab capture fails, and can start again afterwards', async () => {
    tabCaptureError = 'Cannot capture a tab with an active stream.';
    const tab = await mod.resolveCaptureTab(7, undefined);
    await expect(mod.startCaptureWithMode('audio', tab, false)).rejects.toThrow('tabCapture:');
    expect(events).toContain('fetch:abort');
    expect(events).not.toContain('message:PAPER_OFFSCREEN_START_RECORDING');
    expect(mod.isCaptureStarting()).toBe(false);

    tabCaptureError = null;
    await mod.startCaptureWithMode('audio', tab, false);
    expect(mod.getCaptureState()).toBe('capturing');
  });

  test('refuses a tab that is not a call, before calling the server', async () => {
    const tab = await mod.resolveCaptureTab(11, undefined);
    await expect(mod.startCaptureWithMode('audio', tab, false)).rejects.toThrow(NOT_A_MEETING_TAB_MESSAGE);
    expect(events).not.toContain('fetch:start');
    expect(events.some((e) => e.startsWith('tabCapture:'))).toBe(false);
    expect(mod.isCaptureStarting()).toBe(false);
  });

  test('aborts the server recording when the offscreen recorder refuses', async () => {
    offscreenStartResponse = { ok: false, error: 'No audio in the shared source' };
    const tab = await mod.resolveCaptureTab(7, undefined);
    await expect(mod.startCaptureWithMode('audio', tab, false)).rejects.toThrow('No audio');
    expect(events).toContain('fetch:abort');
  });
});

describe('stopCapture', () => {
  test('a slow stop does not reset a recording started while it was finishing', async () => {
    const meet = await mod.resolveCaptureTab(7, undefined);
    await mod.startCaptureWithMode('audio', meet, false);
    expect(mod.getCaptureState()).toBe('capturing');

    holdStop = true;
    const stopping = mod.stopCapture();
    while (!releaseStop) await new Promise((r) => setTimeout(r, 1));

    // The recorder has already let go: a new recording starts in another tab.
    nextRecordingId = 'rec-2';
    const teams = await mod.resolveCaptureTab(9, undefined);
    await mod.startCaptureWithMode('audio', teams, false);
    expect(mod.getCapturedSourceTabId()).toBe(9);

    releaseStop();
    await stopping;
    expect(mod.getCaptureState()).toBe('capturing');
    expect(mod.getCapturedSourceTabId()).toBe(9);
  });
});

describe('listMeetingTabs', () => {
  test('lists only meeting tabs, calls first (sounding ones first), without the asking tab', async () => {
    const list = await mod.listMeetingTabs(9);
    expect(list.map((t) => t.id)).toEqual([13, 7, 12]);
    expect(list.map((t) => t.site)).toEqual(['Zoom', 'Google Meet', 'Google Meet']);
    expect(list.map((t) => t.inCall)).toEqual([true, true, false]);
    // A tab without a title is named after its site.
    expect(list[2]!.title).toBe('Google Meet');
  });
});

describe('resolveCaptureTab', () => {
  test('prefers the requested tab, then the panel tab, then the active tab', async () => {
    expect((await mod.resolveCaptureTab(9, 7)).id).toBe(9);
    expect((await mod.resolveCaptureTab(undefined, 7)).id).toBe(7);
    expect((await mod.resolveCaptureTab(undefined, undefined)).id).toBe(9);
  });

  test('fails clearly when the tab is gone', async () => {
    await expect(mod.resolveCaptureTab(404, undefined)).rejects.toThrow('gone');
  });
});
