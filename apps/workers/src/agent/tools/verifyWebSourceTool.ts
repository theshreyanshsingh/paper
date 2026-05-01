import { z } from 'zod';
import type { WorkerTool } from './types';
import { MAX_TOOL_OUTPUT_CHARS } from '../context';

const FETCH_TIMEOUT_MS = 14_000;
const MAX_RESPONSE_BYTES = 1_200_000;
const TEXT_EXCERPT_MAX = 50_000;

const inputSchema = z.object({
  url: z.string().url().max(2048),
  /** Person name, agency, company, or brand you expect this page to substantively mention (verbatim helps). */
  entity_to_verify: z.string().min(1).max(500),
  /** Optional: extra strings (role, product, parent org) that should appear near the entity for a strong match. */
  context_note: z.string().max(400).optional(),
});

const schema = {
  type: 'object',
  properties: {
    url: {
      type: 'string',
      description: 'Full https URL to open and read (same string you plan to cite in Sources:).',
    },
    entity_to_verify: {
      type: 'string',
      description:
        'The person, agency, government body, or business name to confirm appears in substantive page text.',
    },
    context_note: {
      type: 'string',
      description:
        'Optional corroboration: e.g. job title, product, parent company — used to tighten verification.',
    },
  },
  required: ['url', 'entity_to_verify'],
  additionalProperties: false,
} as const;

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'inc',
  'llc',
  'ltd',
  'corp',
]);

function trimToolText(s: string): string {
  if (s.length <= MAX_TOOL_OUTPUT_CHARS) return s;
  return `${s.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n…[truncated]`;
}

/** SSRF guard: allow only public http(s), block obvious local/private targets and follow-up redirects. */
export function assertUrlAllowedForFetch(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost')
  ) {
    return null;
  }
  if (host === '[::1]' || host === '::1') return null;

  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) {
    const a = Number(m[1]),
      b = Number(m[2]),
      c = Number(m[3]),
      d = Number(m[4]);
    if ([a, b, c, d].some((n) => n > 255)) return null;
    if (a === 127 || a === 0) return null;
    if (a === 10) return null;
    if (a === 169 && b === 254) return null;
    if (a === 172 && b >= 16 && b <= 31) return null;
    if (a === 192 && b === 168) return null;
  }

  return u;
}

function htmlToPlainText(html: string): string {
  const noSkip = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ');
  const withNl = noSkip.replace(/<\/(p|div|tr|li|h[1-6]|br)\b[^>]*>/gi, '\n');
  const stripped = withNl.replace(/<[^>]+>/g, ' ');
  const decoded = stripped
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
  return decoded.replace(/[ \t\r\f\v]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

function extractTitle(html: string): string | undefined {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m?.[1]) return undefined;
  const t = m[1].replace(/\s+/g, ' ').trim();
  return t.length > 0 ? t.slice(0, 300) : undefined;
}

async function readBodyWithCap(res: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      if (total + value.byteLength <= maxBytes) {
        chunks.push(value);
        total += value.byteLength;
      } else {
        const rest = maxBytes - total;
        if (rest > 0) chunks.push(value.slice(0, rest));
        total = maxBytes;
        await reader.cancel();
        break;
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* noop */
    }
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}

function normSpace(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

function significantTokens(s: string): string[] {
  return normSpace(s)
    .split(/[\s,/|&]+/g)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function findEvidenceWindow(hay: string, needle: string, windowHalf = 180): string | undefined {
  const i = hay.toLowerCase().indexOf(needle.toLowerCase());
  if (i < 0) return undefined;
  const start = Math.max(0, i - windowHalf);
  const end = Math.min(hay.length, i + needle.length + windowHalf);
  const slice = hay.slice(start, end).replace(/\s+/g, ' ').trim();
  return slice.length > 320 ? `${slice.slice(0, 317)}…` : slice;
}

type Verdict = 'supported' | 'partial' | 'not_found' | 'fetch_failed' | 'blocked_url';

function scoreEntityInText(
  pageText: string,
  entity: string,
  contextNote: string | undefined
): { verdict: Verdict; confidence: string; evidence?: string; notes: string } {
  const hay = pageText.length > TEXT_EXCERPT_MAX ? pageText.slice(0, TEXT_EXCERPT_MAX) : pageText;
  const hayLower = hay.toLowerCase();
  const entityTrim = entity.replace(/\s+/g, ' ').trim();
  if (!entityTrim) {
    return { verdict: 'not_found', confidence: 'low', notes: 'Empty entity_to_verify.' };
  }

  const phrase = normSpace(entityTrim);
  const idxPhrase = phrase.length >= 3 ? hayLower.indexOf(phrase) : -1;

  const tokens = significantTokens(entityTrim);
  let tokenHits = 0;
  for (const t of tokens) {
    if (hayLower.includes(t)) tokenHits++;
  }
  const tokenRatio = tokens.length > 0 ? tokenHits / tokens.length : 0;

  const firstMatchedToken = tokens.find((t) => hayLower.includes(t));

  let evidence =
    idxPhrase >= 0
      ? findEvidenceWindow(hay, entityTrim)
      : firstMatchedToken
        ? findEvidenceWindow(hay, firstMatchedToken)
        : undefined;

  let verdict: Verdict;
  let confidence: string;
  let notes: string;

  if (idxPhrase >= 0 && phrase.length >= 4) {
    verdict = 'supported';
    confidence = 'high';
    notes = 'Full entity phrase found in page text.';
  } else if (tokens.length >= 2 && tokenRatio >= 0.85) {
    verdict = 'supported';
    confidence = 'medium';
    notes = 'Most distinctive entity tokens found together in page text.';
  } else if (tokens.length === 1 && tokenHits === 1) {
    verdict = 'partial';
    confidence = 'low';
    notes = 'Single token match only — confirm it refers to the same entity (common name risk).';
  } else if (tokenRatio >= 0.5 && tokens.length >= 2) {
    verdict = 'partial';
    confidence = 'medium';
    notes = 'Some entity tokens found; page may discuss related but different subject.';
  } else {
    verdict = 'not_found';
    confidence = 'low';
    notes = 'Entity phrase/tokens not found in substantive body text (may be image-only, paywalled, or wrong page).';
  }

  const noteCtx = contextNote?.trim();
  if (noteCtx && noteCtx.length > 2) {
    const ctxTokens = significantTokens(noteCtx);
    if (ctxTokens.length > 0) {
      const anchor = idxPhrase >= 0 ? idxPhrase : firstMatchedToken ? hayLower.indexOf(firstMatchedToken) : -1;
      const checkHay =
        anchor >= 0
          ? hay.slice(Math.max(0, anchor - 400), Math.min(hay.length, anchor + 800))
          : hay.slice(0, 6000);
      const wlow = checkHay.toLowerCase();
      const ctxHit = ctxTokens.filter((t) => wlow.includes(t)).length;
      if (ctxHit === 0) {
        verdict = verdict === 'supported' ? 'partial' : verdict;
        confidence = verdict === 'partial' ? 'medium' : confidence;
        notes +=
          ' Context_note keywords not found near the entity mention — downgrade certainty or skip this URL.';
      }
    }
  }

  if (!evidence && hay.length > 0) {
    evidence = hay.replace(/\s+/g, ' ').trim().slice(0, 240);
    if (evidence.length === 240) evidence = `${evidence}…`;
  }

  return { verdict, confidence, evidence, notes };
}

/**
 * Deep research only: fetch a candidate citation URL and confirm the entity appears in page text (SSRF-guarded).
 */
export function buildVerifyWebSourceTool(): WorkerTool {
  return {
    name: 'paper_verify_web_source',
    description:
      'Open one https URL (server-side), extract readable text, and check that `entity_to_verify` (person, agency, or business) appears before you list that URL under `Sources:`. Call once per URL you intend to cite. Parallel-safe.',
    parametersJsonSchema: schema as unknown as Record<string, unknown>,
    isConcurrencySafe: true,
    inputSchema,
    async execute(ctx, raw) {
      const parsed = inputSchema.safeParse(raw);
      if (!parsed.success) {
        return '<tool_use_error>Invalid parameters for paper_verify_web_source.</tool_use_error>';
      }
      const { url: rawUrl, entity_to_verify, context_note } = parsed.data;

      const initial = assertUrlAllowedForFetch(rawUrl);
      if (!initial) {
        return trimToolText(
          [
            '## Source verification',
            `- url: ${rawUrl}`,
            `- entity_requested: ${entity_to_verify}`,
            '- verdict: **blocked_url**',
            '- notes: URL failed security policy (non-public or disallowed host). Do not cite.',
          ].join('\n')
        );
      }

      let res: Response;
      try {
        const ac = new AbortController();
        const to = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
        const onParentAbort = () => ac.abort();
        if (ctx.signal) {
          if (ctx.signal.aborted) {
            clearTimeout(to);
            return trimToolText(
              [
                '## Source verification',
                `- url: ${rawUrl}`,
                `- entity_requested: ${entity_to_verify}`,
                '- verdict: **fetch_failed**',
                '- notes: Aborted.',
              ].join('\n')
            );
          }
          ctx.signal.addEventListener('abort', onParentAbort, { once: true });
        }
        try {
          res = await fetch(initial.toString(), {
            method: 'GET',
            redirect: 'follow',
            signal: ac.signal,
            headers: {
              Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
              'User-Agent': 'PaperResearchBot/1.0 (source verification; contact: paper)',
            },
          });
        } finally {
          clearTimeout(to);
          ctx.signal?.removeEventListener('abort', onParentAbort);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return trimToolText(
          [
            '## Source verification',
            `- url: ${rawUrl}`,
            `- entity_requested: ${entity_to_verify}`,
            '- verdict: **fetch_failed**',
            `- notes: ${msg.slice(0, 240)}`,
            '- Do not treat this URL as verified.',
          ].join('\n')
        );
      }

      const finalUrlStr = res.url;
      if (!assertUrlAllowedForFetch(finalUrlStr)) {
        return trimToolText(
          [
            '## Source verification',
            `- url: ${rawUrl}`,
            `- final_url_after_redirects: ${finalUrlStr}`,
            `- entity_requested: ${entity_to_verify}`,
            '- verdict: **blocked_url**',
            '- notes: Redirect landed on a disallowed URL. Do not cite.',
          ].join('\n')
        );
      }

      if (!res.ok) {
        return trimToolText(
          [
            '## Source verification',
            `- url: ${rawUrl}`,
            `- entity_requested: ${entity_to_verify}`,
            '- verdict: **fetch_failed**',
            `- notes: HTTP ${res.status}`,
            '- Do not treat this URL as verified.',
          ].join('\n')
        );
      }

      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (!ct.includes('text/html') && !ct.includes('text/plain') && !ct.includes('application/xhtml')) {
        return trimToolText(
          [
            '## Source verification',
            `- url: ${rawUrl}`,
            `- entity_requested: ${entity_to_verify}`,
            '- verdict: **fetch_failed**',
            `- notes: Unexpected content-type: ${ct || '(none)'}`,
            '- Do not treat this URL as verified for HTML text match.',
          ].join('\n')
        );
      }

      let bodyBytes: Uint8Array;
      try {
        bodyBytes = await readBodyWithCap(res, MAX_RESPONSE_BYTES);
      } catch {
        return trimToolText(
          [
            '## Source verification',
            `- url: ${rawUrl}`,
            `- entity_requested: ${entity_to_verify}`,
            '- verdict: **fetch_failed**',
            '- notes: Could not read response body.',
          ].join('\n')
        );
      }

      const decoder = new TextDecoder('utf-8');
      const html = decoder.decode(bodyBytes);
      const title = extractTitle(html);
      const pageText = htmlToPlainText(html);
      if (pageText.length < 80) {
        return trimToolText(
          [
            '## Source verification',
            `- url: ${rawUrl}`,
            `- entity_requested: ${entity_to_verify}`,
            '- verdict: **fetch_failed**',
            '- notes: Very little extractable text (paywall, bot block, or non-HTML).',
            ...(title ? [`- http_title: ${title}`] : []),
          ].join('\n')
        );
      }

      const scored = scoreEntityInText(pageText, entity_to_verify, context_note);
      const lines = [
        '## Source verification',
        `- url: ${rawUrl}`,
        ...(finalUrlStr !== rawUrl ? [`- final_url: ${finalUrlStr}`] : []),
        ...(title ? [`- http_title: ${title}`] : []),
        `- entity_requested: ${entity_to_verify}`,
        ...(context_note ? [`- context_note: ${context_note}`] : []),
        `- verdict: **${scored.verdict}**`,
        `- confidence: ${scored.confidence}`,
        `- notes: ${scored.notes}`,
      ];
      if (scored.evidence) {
        lines.push(`- evidence_snippet: ${scored.evidence.replace(/\n/g, ' ')}`);
      }

      return trimToolText(lines.join('\n'));
    },
  };
}
