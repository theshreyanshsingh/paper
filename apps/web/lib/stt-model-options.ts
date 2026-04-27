export type SttModelOption = { id: string; label: string };

/** OpenRouter model ids known to work for audio/video WebM STT in this app. */
export const STT_MODEL_OPTIONS: SttModelOption[] = [
  { id: 'google/gemini-2.0-flash-001', label: 'Gemini 2.0 Flash' },
  { id: 'google/gemini-2.5-flash-preview-05-20', label: 'Gemini 2.5 Flash (preview)' },
  { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' },
];

export const DEFAULT_STT_MODEL_ID = STT_MODEL_OPTIONS[0]!.id;

export const STT_MODEL_STORAGE_KEY = 'paper:openRouterSttModel';
