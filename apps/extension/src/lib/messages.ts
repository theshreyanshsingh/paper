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
} as const;

export type PaperMessageType = (typeof PAPER_MESSAGE)[keyof typeof PAPER_MESSAGE];
