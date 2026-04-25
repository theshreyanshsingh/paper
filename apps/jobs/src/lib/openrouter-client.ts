/**
 * OpenRouter (OpenAI-compatible) — shared URL + attribution headers.
 * @see https://openrouter.ai/docs#request-headers
 *
 * Set OPENROUTER_HTTP_REFERER to your public site (or use OPENROUTER_APP_URL / PAPER_APP_URL).
 * Set OPENROUTER_X_TITLE for the `X-Title` header (app name in OpenRouter stats).
 */
export function getOpenRouterBaseUrl(): string {
  return (process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1').replace(/\/$/, '');
}

/**
 * Optional attribution headers (Referer + X-Title) — required for OpenRouter rankings/leaderboard.
 * Does not include Authorization; merge with your Bearer in callers.
 */
export function getOpenRouterAttributionHeaders(): Record<string, string> {
  const referer =
    process.env.OPENROUTER_HTTP_REFERER?.trim() ||
    process.env.OPENROUTER_APP_URL?.trim() ||
    process.env.PAPER_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    'https://github.com/paper-ship/paper';

  const title = process.env.OPENROUTER_X_TITLE?.trim() || 'Paper';

  return {
    'HTTP-Referer': referer,
    'X-Title': title,
  };
}

export function getOpenRouterJsonHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...getOpenRouterAttributionHeaders(),
  };
}
