import {
  PAPER_API_BASE_KEY,
  PAPER_DEFAULT_API_BASE,
  PAPER_DEFAULT_WORKSPACE_ID,
  PAPER_RECORDING_MODE_KEY,
  PAPER_SESSION_KEY,
  PAPER_WORKSPACE_ID_KEY,
  recordingModeSchema,
  sessionStateSchema,
  type RecordingMode,
  type SessionState,
} from '@paper/shared';

const DEFAULT_BASE = 'http://localhost:3000';

export async function getAppBaseUrl(): Promise<string> {
  const { paperAppBaseUrl } = await chrome.storage.local.get('paperAppBaseUrl');
  return typeof paperAppBaseUrl === 'string' ? paperAppBaseUrl : DEFAULT_BASE;
}

export async function setAppBaseUrl(url: string): Promise<void> {
  await chrome.storage.local.set({ paperAppBaseUrl: url });
}

export async function getApiBaseUrl(): Promise<string> {
  const raw = await chrome.storage.local.get([PAPER_API_BASE_KEY]);
  const v = raw[PAPER_API_BASE_KEY] as unknown;
  return typeof v === 'string' && v.length > 0 ? v : PAPER_DEFAULT_API_BASE;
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

export async function getSession(): Promise<SessionState> {
  const raw = await chrome.storage.local.get([PAPER_SESSION_KEY]);
  const v = raw[PAPER_SESSION_KEY] as unknown;
  const parsed = sessionStateSchema.safeParse(v);
  if (parsed.success) return parsed.data;
  return { signedIn: false };
}

export async function setSession(s: SessionState): Promise<void> {
  const parsed = sessionStateSchema.parse(s);
  await chrome.storage.local.set({ [PAPER_SESSION_KEY]: parsed });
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
