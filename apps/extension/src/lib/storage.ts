import {
  PAPER_API_BASE_KEY,
  PAPER_APP_BASE_KEY,
  PAPER_DEFAULT_API_BASE,
  PAPER_DEFAULT_APP_BASE,
  PAPER_DEFAULT_WORKSPACE_ID,
  PAPER_OAUTH_STATE_KEY,
  PAPER_RECORDING_MODE_KEY,
  PAPER_INCLUDE_MIC_KEY,
  PAPER_EXT_MIC_PRIMER_KEY,
  PAPER_SESSION_KEY,
  PAPER_WORKSPACE_ID_KEY,
  recordingModeSchema,
  sessionStateSchema,
  type RecordingMode,
  type SessionState,
} from '@paper/shared';

const LEGACY_APP_BASE_KEY = 'paperAppBaseUrl';

/** Dev/watch builds set `VITE_ALLOW_LOOPBACK_APP_STORAGE=1` so localhost overrides still work. */
function allowLoopbackStorageOverride(): boolean {
  const v = import.meta.env.VITE_ALLOW_LOOPBACK_APP_STORAGE;
  return v === '1' || v === 'true';
}

function isLoopbackUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

function bundledDefaultIsHttps(defaultUrl: string): boolean {
  try {
    return new URL(defaultUrl).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Production `vite build` ships https defaults; many testers still have `localhost` left in
 * `chrome.storage.local` from an older dev session — that would override defaults and send
 * "Continue in your browser" to the wrong origin. Drop stale loopback storage for prod bundles.
 */
function shouldDropStaleLoopbackStorage(storedUrl: string, defaultUrl: string): boolean {
  if (allowLoopbackStorageOverride()) return false;
  if (import.meta.env.MODE !== 'production') return false;
  if (!bundledDefaultIsHttps(defaultUrl)) return false;
  return isLoopbackUrl(storedUrl);
}

export async function getAppBaseUrl(): Promise<string> {
  const raw = await chrome.storage.local.get([PAPER_APP_BASE_KEY, LEGACY_APP_BASE_KEY]);
  const current = raw[PAPER_APP_BASE_KEY] as unknown;
  if (typeof current === 'string' && current.length > 0) {
    if (shouldDropStaleLoopbackStorage(current, PAPER_DEFAULT_APP_BASE)) {
      await chrome.storage.local.remove([PAPER_APP_BASE_KEY, LEGACY_APP_BASE_KEY]);
      return PAPER_DEFAULT_APP_BASE;
    }
    return current;
  }
  const legacy = raw[LEGACY_APP_BASE_KEY] as unknown;
  if (typeof legacy === 'string' && legacy.length > 0) {
    if (shouldDropStaleLoopbackStorage(legacy, PAPER_DEFAULT_APP_BASE)) {
      await chrome.storage.local.remove([PAPER_APP_BASE_KEY, LEGACY_APP_BASE_KEY]);
      return PAPER_DEFAULT_APP_BASE;
    }
    return legacy;
  }
  return PAPER_DEFAULT_APP_BASE;
}

export async function setAppBaseUrl(url: string): Promise<void> {
  await chrome.storage.local.set({ [PAPER_APP_BASE_KEY]: url });
  await chrome.storage.local.remove([LEGACY_APP_BASE_KEY]);
}

export async function getApiBaseUrl(): Promise<string> {
  const raw = await chrome.storage.local.get([PAPER_API_BASE_KEY]);
  const v = raw[PAPER_API_BASE_KEY] as unknown;
  if (typeof v === 'string' && v.length > 0) {
    if (shouldDropStaleLoopbackStorage(v, PAPER_DEFAULT_API_BASE)) {
      await chrome.storage.local.remove([PAPER_API_BASE_KEY]);
      return PAPER_DEFAULT_API_BASE;
    }
    return v;
  }
  return PAPER_DEFAULT_API_BASE;
}

export async function setApiBaseUrl(url: string): Promise<void> {
  await chrome.storage.local.set({ [PAPER_API_BASE_KEY]: url });
}

export async function getWorkspaceId(): Promise<string> {
  const raw = await chrome.storage.local.get([PAPER_WORKSPACE_ID_KEY]);
  const v = raw[PAPER_WORKSPACE_ID_KEY] as unknown;
  return typeof v === 'string' && v.length > 0 ? v : PAPER_DEFAULT_WORKSPACE_ID;
}

export async function setWorkspaceId(id: string): Promise<void> {
  await chrome.storage.local.set({ [PAPER_WORKSPACE_ID_KEY]: id });
}

export async function getOauthState(): Promise<string | undefined> {
  const raw = await chrome.storage.local.get([PAPER_OAUTH_STATE_KEY]);
  const v = raw[PAPER_OAUTH_STATE_KEY] as unknown;
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

export async function setOauthState(state: string | undefined): Promise<void> {
  if (!state) {
    await chrome.storage.local.remove([PAPER_OAUTH_STATE_KEY]);
    return;
  }
  await chrome.storage.local.set({ [PAPER_OAUTH_STATE_KEY]: state });
}

export async function getSession(): Promise<SessionState | null> {
  const raw = await chrome.storage.local.get([PAPER_SESSION_KEY]);
  const v = raw[PAPER_SESSION_KEY] as unknown;
  const parsed = sessionStateSchema.safeParse(v);
  if (!parsed.success) {
    await chrome.storage.local.remove([PAPER_SESSION_KEY]);
    return null;
  }
  const expiresAtMs = new Date(parsed.data.expiresAt).getTime();
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    await chrome.storage.local.remove([PAPER_SESSION_KEY]);
    return null;
  }
  return parsed.data;
}

export async function setSession(s: SessionState): Promise<void> {
  const parsed = sessionStateSchema.parse(s);
  await chrome.storage.local.set({ [PAPER_SESSION_KEY]: parsed });
}

export async function clearSession(): Promise<void> {
  await chrome.storage.local.remove([PAPER_SESSION_KEY]);
}

export async function getRecordingMode(): Promise<RecordingMode | undefined> {
  const raw = await chrome.storage.local.get([PAPER_RECORDING_MODE_KEY]);
  const v = raw[PAPER_RECORDING_MODE_KEY] as unknown;
  const parsed = recordingModeSchema.safeParse(v);
  return parsed.success ? parsed.data : undefined;
}

export async function setRecordingMode(mode: RecordingMode): Promise<void> {
  recordingModeSchema.parse(mode);
  await chrome.storage.local.set({ [PAPER_RECORDING_MODE_KEY]: mode });
}

export async function getIncludeMicrophone(): Promise<boolean> {
  const raw = await chrome.storage.local.get([PAPER_INCLUDE_MIC_KEY]);
  const v = raw[PAPER_INCLUDE_MIC_KEY] as unknown;
  if (typeof v === 'boolean') {
    return v;
  }
  return true;
}

export async function setIncludeMicrophone(on: boolean): Promise<void> {
  await chrome.storage.local.set({ [PAPER_INCLUDE_MIC_KEY]: on });
}

export async function getExtMicPrimer(): Promise<boolean> {
  const raw = await chrome.storage.local.get([PAPER_EXT_MIC_PRIMER_KEY]);
  return raw[PAPER_EXT_MIC_PRIMER_KEY] === true;
}

/** Loads workspace preference from API (defaults to enabled when unreachable). */
export async function fetchExtensionParticipantEmailsEnabled(accessToken: string, apiBase: string): Promise<boolean> {
  const base = apiBase.replace(/\/$/, '');
  try {
    const res = await fetch(`${base}/v1/me/extension-preferences`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      return true;
    }
    const data = (await res.json()) as { participantEmailsEnabled?: boolean };
    return data.participantEmailsEnabled !== false;
  } catch {
    return true;
  }
}
