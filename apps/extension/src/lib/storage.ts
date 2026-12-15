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
/** `chrome.storage.local`: badge the Paper icon ("REC?") when a call starts in a meeting tab (default on). */
export const PAPER_ASK_TO_RECORD_KEY = 'paperAskToRecord';

/** Dev/watch builds set `VITE_ALLOW_LOOPBACK_APP_STORAGE=1` so localhost overrides still work. */
function allowBaseUrlStorageOverride(): boolean {
  const v = import.meta.env.VITE_ALLOW_LOOPBACK_APP_STORAGE;
  return v === '1' || v === 'true' || import.meta.env.MODE !== 'production';
}

/**
 * Production packages must use the compiled Paper origins. Dev/watch builds may still override
 * them in storage for local web/API iteration.
 */
function shouldDropStoredBaseUrl(): boolean {
  return !allowBaseUrlStorageOverride();
}

export async function getAppBaseUrl(): Promise<string> {
  const raw = await chrome.storage.local.get([PAPER_APP_BASE_KEY, LEGACY_APP_BASE_KEY]);
  const current = raw[PAPER_APP_BASE_KEY] as unknown;
  if (typeof current === 'string' && current.length > 0) {
    if (shouldDropStoredBaseUrl()) {
      await chrome.storage.local.remove([PAPER_APP_BASE_KEY, LEGACY_APP_BASE_KEY]);
      return PAPER_DEFAULT_APP_BASE;
    }
    return current;
  }
  const legacy = raw[LEGACY_APP_BASE_KEY] as unknown;
  if (typeof legacy === 'string' && legacy.length > 0) {
    if (shouldDropStoredBaseUrl()) {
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
    if (shouldDropStoredBaseUrl()) {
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

function parseRecordingMode(v: unknown): RecordingMode | undefined {
  const parsed = recordingModeSchema.safeParse(v);
  return parsed.success ? parsed.data : undefined;
}

export async function getRecordingMode(): Promise<RecordingMode | undefined> {
  const raw = await chrome.storage.local.get([PAPER_RECORDING_MODE_KEY]);
  return parseRecordingMode(raw[PAPER_RECORDING_MODE_KEY]);
}

export async function setRecordingMode(mode: RecordingMode): Promise<void> {
  recordingModeSchema.parse(mode);
  await chrome.storage.local.set({ [PAPER_RECORDING_MODE_KEY]: mode });
}

/** Default on: tab sound and the microphone. */
function parseIncludeMicrophone(v: unknown): boolean {
  return typeof v === 'boolean' ? v : true;
}

export async function getIncludeMicrophone(): Promise<boolean> {
  const raw = await chrome.storage.local.get([PAPER_INCLUDE_MIC_KEY]);
  return parseIncludeMicrophone(raw[PAPER_INCLUDE_MIC_KEY]);
}

export async function setIncludeMicrophone(on: boolean): Promise<void> {
  await chrome.storage.local.set({ [PAPER_INCLUDE_MIC_KEY]: on });
}

export async function getAskToRecord(): Promise<boolean> {
  const raw = await chrome.storage.local.get([PAPER_ASK_TO_RECORD_KEY]);
  return raw[PAPER_ASK_TO_RECORD_KEY] !== false;
}

export async function getExtMicPrimer(): Promise<boolean> {
  const raw = await chrome.storage.local.get([PAPER_EXT_MIC_PRIMER_KEY]);
  return raw[PAPER_EXT_MIC_PRIMER_KEY] === true;
}

/** Gives up on a slow preferences request (the panel never waits on it: see `getPanelPrefs`). */
const PREFERENCES_TIMEOUT_MS = 3_000;

/** `chrome.storage.local`: the workspace's participant-emails setting as last fetched (panel opens with it). */
const PARTICIPANT_EMAILS_ENABLED_KEY = 'paperParticipantEmailsEnabled';

/** The workspace's participant-emails setting from the API; null when unreachable, slow or refused. */
export async function fetchExtensionParticipantEmailsEnabled(
  accessToken: string,
  apiBase: string
): Promise<boolean | null> {
  const base = apiBase.replace(/\/$/, '');
  try {
    const res = await fetch(`${base}/v1/me/extension-preferences`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(PREFERENCES_TIMEOUT_MS),
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as { participantEmailsEnabled?: boolean };
    return data.participantEmailsEnabled !== false;
  } catch {
    return null;
  }
}

/**
 * Fetch the participant-emails setting and remember it for the next panel. Null (setting unknown)
 * leaves the remembered value alone. The Worker enforces the setting either way: it ignores
 * participants sent while it is off.
 */
export async function refreshParticipantEmailsEnabled(accessToken: string): Promise<boolean | null> {
  const enabled = await fetchExtensionParticipantEmailsEnabled(accessToken, await getApiBaseUrl());
  if (enabled !== null) {
    await chrome.storage.local.set({ [PARTICIPANT_EMAILS_ENABLED_KEY]: enabled }).catch(() => undefined);
  }
  return enabled;
}

/** Everything the panel shows, read in one go (one storage round trip, no network). */
export type PanelPrefs = {
  session: SessionState | null;
  recordingMode: RecordingMode | undefined;
  includeMicrophone: boolean;
  extMicPrimed: boolean;
  askToRecord: boolean;
  /** Last known participant-emails setting (on until the API said otherwise). */
  participantEmailsEnabled: boolean;
  /** The stored workspace id, if any (the panel keeps it in step with the session's). */
  storedWorkspaceId: string | undefined;
};

export async function getPanelPrefs(): Promise<PanelPrefs> {
  const [session, raw] = await Promise.all([
    getSession(),
    chrome.storage.local.get([
      PAPER_RECORDING_MODE_KEY,
      PAPER_INCLUDE_MIC_KEY,
      PAPER_EXT_MIC_PRIMER_KEY,
      PAPER_ASK_TO_RECORD_KEY,
      PARTICIPANT_EMAILS_ENABLED_KEY,
      PAPER_WORKSPACE_ID_KEY,
    ]),
  ]);
  const ws = raw[PAPER_WORKSPACE_ID_KEY] as unknown;
  return {
    session,
    recordingMode: parseRecordingMode(raw[PAPER_RECORDING_MODE_KEY]),
    includeMicrophone: parseIncludeMicrophone(raw[PAPER_INCLUDE_MIC_KEY]),
    extMicPrimed: raw[PAPER_EXT_MIC_PRIMER_KEY] === true,
    askToRecord: raw[PAPER_ASK_TO_RECORD_KEY] !== false,
    participantEmailsEnabled: raw[PARTICIPANT_EMAILS_ENABLED_KEY] !== false,
    storedWorkspaceId: typeof ws === 'string' && ws.length > 0 ? ws : undefined,
  };
}
