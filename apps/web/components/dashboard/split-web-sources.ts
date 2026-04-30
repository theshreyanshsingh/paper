/**
 * Assistant replies that used web search often end with a final "Sources:" line.
 * Split that block out so the UI can show it in a dedicated bordered region.
 */
export type SplitWebSourcesResult = {
  body: string;
  /** Raw text after "Sources:" (domains, URLs, or short tool-style lines). */
  sourcesText: string | null;
};

/**
 * Trailing paragraph only — avoids grabbing "sources" mid-sentence.
 * Supported: Sources: | **Sources:** | **Sources**:
 */
const TRAILING_SOURCES_RE =
  /\n+(?:\*\*Sources:\*\*|\*\*Sources\*\*:|Sources:)\s*([\s\S]*)$/m;

const ONLY_SOURCES_RE =
  /^\s*(?:\*\*Sources:\*\*|\*\*Sources\*\*:|Sources:)\s*([\s\S]*)$/m;

export function splitTrailingWebSourcesMarkdown(markdown: string): SplitWebSourcesResult {
  const text = markdown ?? '';
  const t = text.trimEnd();
  if (!t) return { body: text, sourcesText: null };

  const endMatch = t.match(TRAILING_SOURCES_RE);
  if (endMatch && endMatch.index != null) {
    const body = t.slice(0, endMatch.index).trimEnd();
    const sourcesText = (endMatch[1] ?? '').trim() || null;
    return { body: body || '', sourcesText };
  }

  const onlyMatch = t.match(ONLY_SOURCES_RE);
  if (onlyMatch) {
    return { body: '', sourcesText: (onlyMatch[1] ?? '').trim() || null };
  }

  return { body: text, sourcesText: null };
}

/** Split “Sources” body into displayable entries (domains, URLs, or "Title — url"). */
export function parseWebSourceLines(sourcesText: string): string[] {
  const raw = sourcesText.replace(/\r\n/g, '\n').trim();
  if (!raw) return [];

  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^[-*•]\s+/, ''));

  if (lines.length > 1) return lines;

  const one = lines[0] ?? '';
  if (!one.includes(',') && !one.includes(';')) return [one];

  return one
    .split(/\s*[,;]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** If token is “Title — url-or-host”, return the RHS for linking. */
export function stripTitleFromSourceToken(token: string): string {
  const t = token.trim();
  const m = t.match(/^(.*?)\s+[—–-]\s+(.+)$/);
  if (!m) return t;
  const right = m[2].trim();
  return right.length > 0 ? right : t;
}

export function sourceTokenToUrl(token: string): string {
  const t = stripTitleFromSourceToken(token).trim();
  if (!t) return '';
  if (/^https?:\/\//i.test(t)) return t;
  return `https://${t.replace(/^\/+/, '')}`;
}

function hostnameFromToken(t: string): string {
  const s = t.trim();
  if (!s) return '';
  try {
    if (/^https?:\/\//i.test(s)) {
      const u = new URL(s);
      return u.hostname.replace(/^www\./, '') || s;
    }
  } catch {
    /* fall through */
  }
  const withoutProto = s.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  const host = withoutProto.split(/[\/?#]/)[0] ?? '';
  return host || s;
}

export function displaySourceLabel(token: string): string {
  const raw = token.trim();
  const m = raw.match(/^(.*?)\s+[—–-]\s+(.+)$/);
  if (m) {
    const left = m[1].trim();
    if (left.length > 0) return left;
    return hostnameFromToken(m[2].trim());
  }
  return hostnameFromToken(raw);
}

/** Collapsed Sources row: hostname only (no path, no scheme), lowercased where possible. */
export function domainOnlyForSourcesRow(canonicalHttpsUrl: string): string {
  const raw = canonicalHttpsUrl.trim();
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return u.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    const s = raw.replace(/^https?:\/\//i, '');
    const host = s.split(/[\/?#]/)[0] ?? s;
    return host.replace(/^www\./i, '').toLowerCase() || s.slice(0, 64);
  }
}

/** Horizontal strip preview: hostname + path + short query (`github.com/org/repo?q=`), no scheme. */
export function compactUrlForSourcesStrip(canonicalHttpsUrl: string): string {
  const raw = canonicalHttpsUrl.trim();
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.replace(/^www\./i, '');
    const pathNoSlash = u.pathname.replace(/\/$/, '') || '';
    let search = u.search || '';
    if (search.length > 36) search = `${search.slice(0, 34)}…`;
    let out = `${host}${pathNoSlash}`;
    if (search) out += search;
    if (out.length > 140) out = `${out.slice(0, 137)}…`;
    return out;
  } catch {
    let s = raw.replace(/^https?:\/\//i, '');
    if (s.length > 140) s = `${s.slice(0, 137)}…`;
    return s;
  }
}

export function buildSourceClipboardFormats(sourcesText: string): {
  newlineUrls: string;
  commaUrls: string;
  markdownBullets: string;
} | null {
  const tokens = parseWebSourceLines(sourcesText);
  const hrefs: string[] = [];
  for (const tok of tokens) {
    const normalized = sourceTokenToUrl(tok);
    if (!normalized) continue;
    const t = tok.trim();
    const href = /^https?:\/\//i.test(t) ? t.replace(/\s+/g, '').trimEnd() : normalized.trim();
    if (href) hrefs.push(href);
  }
  if (hrefs.length === 0) return null;
  const uniq = [...new Set(hrefs)];
  return {
    newlineUrls: uniq.join('\n'),
    commaUrls: uniq.join(', '),
    markdownBullets: uniq.map((u) => `- ${u}`).join('\n'),
  };
}

/**
 * Remove inline *Sites:* / Site: citation lines (often with markdown links) so sources only appear in the sources box.
 */
export function stripInlineSiteCitationLines(markdown: string): string {
  const lines = (markdown ?? '').split('\n');
  const out: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    const withoutList = trimmed.replace(/^(\d+[.)]|[*+\-])\s+/, '').trim();
    if (/^(?:\*|_){0,2}\s*[Ss]ites?\s*(?:\*|_){0,2}\s*:/.test(withoutList)) continue;
    if (/^(?:\*|_){0,2}\s*[Ss]ite\s*(?:\*|_){0,2}\s*:/.test(withoutList)) continue;
    if (/^[Ss]ites?\s*:/i.test(withoutList)) continue;
    out.push(raw);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}
