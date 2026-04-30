/**
 * OpenRouter model ids allowed for dashboard Paper agent chat.
 * Keep in sync with worker validation (`apps/workers/src/agent/chat-model.ts`).
 */
export const DASHBOARD_CHAT_MODEL_IDS = [
  'moonshotai/kimi-k2.6',
  'anthropic/claude-opus-4.7',
  'openai/gpt-4o',
  'openai/gpt-4o-mini',
  'anthropic/claude-3.5-sonnet',
  'google/gemini-3.1-pro-preview',
  'google/gemini-2.5-flash-preview-05-20',
] as const;

export type DashboardChatModelId = (typeof DASHBOARD_CHAT_MODEL_IDS)[number];

export function isAllowedDashboardChatModelId(id: string): id is DashboardChatModelId {
  return (DASHBOARD_CHAT_MODEL_IDS as readonly string[]).includes(id);
}

/** Default when user has not saved a preference (matches worker env fallback). */
export const DEFAULT_DASHBOARD_CHAT_MODEL_ID: DashboardChatModelId = 'moonshotai/kimi-k2.6';

export const DASHBOARD_CHAT_MODEL_OPTIONS: Array<{ id: DashboardChatModelId; label: string }> = [
  { id: 'moonshotai/kimi-k2.6', label: 'Kimi K2.6 (Moonshot)' },
  { id: 'anthropic/claude-opus-4.7', label: 'Claude Opus 4.7' },
  { id: 'openai/gpt-4o', label: 'GPT-4o' },
  { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' },
  { id: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet' },
  { id: 'google/gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)' },
  { id: 'google/gemini-2.5-flash-preview-05-20', label: 'Gemini 2.5 Flash (preview)' },
];
