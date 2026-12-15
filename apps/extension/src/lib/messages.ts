/**
 * Background ↔ popup / content message types (string literals for MV3). The extension does **not**
 * collect transcript text in the browser — STT is owned by `apps/jobs` (per-part WebM STT via
 * OpenRouter). Web Speech / `SpeechRecognition` paths have been removed.
 */
export const PAPER_MESSAGE = {
  SET_RECORDING_MODE: 'PAPER_SET_RECORDING_MODE',
  /** Open the web app login and `/extension/connect` in a new tab. */
  OPEN_EXTENSION_LOGIN: 'PAPER_OPEN_EXTENSION_LOGIN',
  /** Open an arbitrary URL in a new tab (in-page UI cannot use `chrome.tabs` — only the worker can). */
  OPEN_URL_IN_NEW_TAB: 'PAPER_OPEN_URL_IN_NEW_TAB',
  GET_CAPTURE_SOURCES: 'PAPER_GET_CAPTURE_SOURCES',
  START_CAPTURE: 'PAPER_START_CAPTURE',
  GET_STATE: 'PAPER_GET_STATE',
  STOP_CAPTURE: 'PAPER_STOP_CAPTURE',
  /** `{ paused: boolean }`: pause or resume the running recording. */
  SET_PAUSED: 'PAPER_SET_PAUSED',
  /** Mark the current moment of the running recording. */
  MARK_MOMENT: 'PAPER_MARK_MOMENT',
  /** The open Google Meet / Teams / Zoom tabs other than the asking one (panel on another site). */
  LIST_MEETING_TABS: 'PAPER_LIST_MEETING_TABS',
  /** `{ tabId }`: bring that meeting tab to the front (only meeting tabs). */
  FOCUS_TAB: 'PAPER_FOCUS_TAB',
} as const;

export type PaperMessageType = (typeof PAPER_MESSAGE)[keyof typeof PAPER_MESSAGE];

/**
 * `chrome.storage.local` key the service worker rewrites whenever capture starts or stops. Panels
 * (content scripts cannot read `storage.session`) listen for changes and re-sync with `GET_STATE`,
 * so an idle panel in another tab learns about a recording without polling.
 */
export const PAPER_CAPTURE_SIGNAL_KEY = 'paperCaptureSignal' as const;

/** Error codes returned with `{ ok: false, error, code }` from capture start. */
export const PAPER_CAPTURE_ERROR = {
  MIC_DENIED: 'mic_denied',
  ALREADY_RECORDING: 'already_recording',
  /** Another start (double click, or a panel in another tab) is still in progress. */
  ALREADY_STARTING: 'already_starting',
} as const;
