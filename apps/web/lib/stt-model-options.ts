export type SttModelOption = { id: string; label: string };

/** Default STT model on OpenRouter (`apps/jobs` fallback matches this). */
export const DEFAULT_STT_MODEL_ID = 'google/gemini-3.1-flash-lite' as const;

/** OpenRouter model ids known to work for audio/video WebM STT in this app. */
export const STT_MODEL_OPTIONS: SttModelOption[] = [
  { id: DEFAULT_STT_MODEL_ID, label: 'Gemini 3.1 Flash Lite' },
  { id: 'google/gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)' },
  { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' },
];

export const STT_MODEL_STORAGE_KEY = 'paper:openRouterSttModel';

/** Map obsolete or removed ids so prefs / localStorage stay valid after option changes. */
const STT_LEGACY_MODEL_MAP: Record<string, string> = {
  'google/gemini-2.0-flash-001': DEFAULT_STT_MODEL_ID,
  'google/gemini-2.5-flash-preview-05-20': DEFAULT_STT_MODEL_ID,
  'google/gemini-2.5-flash': DEFAULT_STT_MODEL_ID,
};

export function coercePopupSttModelId(saved: string | null | undefined): string {
  const raw = saved?.trim() ?? '';
  const mapped = raw.length > 0 ? STT_LEGACY_MODEL_MAP[raw] ?? raw : '';
  if (mapped && STT_MODEL_OPTIONS.some((m) => m.id === mapped)) return mapped;
  return DEFAULT_STT_MODEL_ID;
}

