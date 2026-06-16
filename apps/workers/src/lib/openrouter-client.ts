import type { PaperBindings } from '../types';

/**
 * OpenRouter attribution headers (Referer + X-Title) for rankings/analytics.
 * @see https://openrouter.ai/docs#request-headers
 */
export function getOpenRouterAttributionHeaders(env: PaperBindings): Record<string, string> {
  const referer =
    env.OPENROUTER_HTTP_REFERER?.trim() ||
    env.OPENROUTER_APP_URL?.trim() ||
    env.PAPER_APP_URL?.trim() ||
    'https://github.com/paper-ship/paper';

  const title = env.OPENROUTER_X_TITLE?.trim() || 'Paper';

  return {
    'HTTP-Referer': referer,
    'X-Title': title,
  };
}

/** JSON request headers including attribution; merge Authorization in callers or use with apiKey. */
export function getOpenRouterJsonHeaders(env: PaperBindings, apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    ...getOpenRouterAttributionHeaders(env),
  };
}
