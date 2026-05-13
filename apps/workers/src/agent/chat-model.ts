import {
  DEFAULT_DASHBOARD_CHAT_MODEL_ID,
  coerceDashboardChatModelId,
  isAllowedDashboardChatModelId,
} from '@paper/shared';
import type { PaperBindings } from '../types';

export function resolveOpenRouterChatModel(
  env: PaperBindings,
  storedPreference: string | null | undefined
): string {
  const s = coerceDashboardChatModelId(typeof storedPreference === 'string' ? storedPreference : '');
  if (s.length > 0 && isAllowedDashboardChatModelId(s)) {
    return s;
  }
  const fallback = coerceDashboardChatModelId(env.OPENROUTER_CHAT_MODEL?.trim() ?? '');
  if (fallback && fallback.length > 0 && isAllowedDashboardChatModelId(fallback)) {
    return fallback;
  }
  return DEFAULT_DASHBOARD_CHAT_MODEL_ID;
}
