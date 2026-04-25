/** Background ↔ popup / content message types (string literals for MV3). */
export const PAPER_MESSAGE = {
  SET_SESSION: 'PAPER_SET_SESSION',
  SET_RECORDING_MODE: 'PAPER_SET_RECORDING_MODE',
  START_CAPTURE: 'PAPER_START_CAPTURE',
  GET_STATE: 'PAPER_GET_STATE',
  STOP_CAPTURE: 'PAPER_STOP_CAPTURE',
} as const;

export type PaperMessageType = (typeof PAPER_MESSAGE)[keyof typeof PAPER_MESSAGE];
