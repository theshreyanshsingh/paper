const PARSE_BASE = 'http://paper.invalid';

/** Allow same-origin relative paths only (avoid open redirects). */
export function safeCallbackUrl(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback;
  // Browsers treat `\` as `/` (so `/\evil.com` is protocol-relative) and strip tabs/newlines.
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;
  let parsed: URL;
  try {
    parsed = new URL(raw, PARSE_BASE);
  } catch {
    return fallback;
  }
  if (parsed.origin !== PARSE_BASE) return fallback;
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}
