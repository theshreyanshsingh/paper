import { z } from 'zod';
import type { WorkerTool } from './types';
import { MAX_TOOL_OUTPUT_CHARS } from '../context';
import { fetchWithRetry } from '../fetch-retry';

const TAVILY_URL = 'https://api.tavily.com/search';
/** Tavily advanced search can be slow; bound it so a stalled call never hangs the agent turn. */
const TAVILY_TIMEOUT_MS = 45_000;

/** Tavily allows up to 20; we stay slightly below common limits and scale down in batch mode for latency. */
export const TAVILY_MAX_RESULTS_CAP = 15;

/** Maximum distinct queries per single `queries` batch (one tool call). */
const BATCH_QUERY_CAP = 36;

/** Parallel Tavily HTTP calls inside one batch partition. */
const BATCH_PARALLELISM = 6;

type TavilySearchResponse = {
  answer?: string;
  results?: Array<{ title?: string; url?: string; content?: string }>;
};

const inputSchema = z
  .object({
    query: z.string().min(1).max(520).optional(),
    /** Deep research: run many complementary searches in one round (distinct angles, synonyms, entities). */
    queries: z.array(z.string().min(1).max(520)).min(1).max(BATCH_QUERY_CAP).optional(),
    max_results: z.coerce.number().int().min(1).max(TAVILY_MAX_RESULTS_CAP).optional(),
    /** Advanced uses Tavily reranked chunks — slower but higher fidelity (recommended for Deep research batches). */
    search_depth: z.enum(['basic', 'advanced']).optional(),
  })
  .superRefine((d, ctx) => {
    const hasSingle = !!(d.query && d.query.trim());
    const hasBatch = !!(d.queries && d.queries.length > 0);
    if (!hasSingle && !hasBatch) {
      ctx.addIssue({ code: 'custom', message: 'Provide `query` (one search) or `queries` (batch).' });
    }
    if (hasSingle && hasBatch) {
      ctx.addIssue({
        code: 'custom',
        message: 'Use either `query` or `queries`, not both. Prefer `queries` for exhaustive Deep research.',
        path: ['queries'],
      });
    }
  });

const schema = {
  type: 'object',
  properties: {
    query: {
      type: 'string',
      description: 'Single web search query. Use when narrowing one gap.',
    },
    queries: {
      type: 'array',
      description: `Deep research preferred: exhaustive list (up to ${BATCH_QUERY_CAP}) of distinct searches (angles, sub-questions, synonyms, timelines, authoritative sources). Executes in parallel on the server.`,
      items: { type: 'string', minLength: 1, maxLength: 520 },
      maxItems: BATCH_QUERY_CAP,
    },
    max_results: {
      type: 'integer',
      description: `Results per query (1–${TAVILY_MAX_RESULTS_CAP}). Larger batches automatically use fewer per-query to stay within tooling limits.`,
      minimum: 1,
      maximum: TAVILY_MAX_RESULTS_CAP,
    },
    search_depth: {
      type: 'string',
      enum: ['basic', 'advanced'],
      description: 'Advanced depth = Tavily reranked chunks (recommended for Deep research); basic is quicker.',
    },
  },
  additionalProperties: false,
} as const;

function trimToolText(s: string): string {
  if (s.length <= MAX_TOOL_OUTPUT_CHARS) return s;
  return `${s.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n…[truncated]`;
}

function dedupeNormalizedQueries(queries: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of queries) {
    const t = raw.replace(/\s+/g, ' ').trim().slice(0, 520);
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= BATCH_QUERY_CAP) break;
  }
  return out;
}

function adaptiveBatchPerQueryCap(dedupedCount: number): number {
  if (dedupedCount <= 8) return 12;
  if (dedupedCount <= 18) return 8;
  return 6;
}

function adaptivePerQueryMaxResults(
  dedupedCount: number,
  requested: number | undefined,
  fallback: number
): number {
  const batchCap = adaptiveBatchPerQueryCap(dedupedCount);
  const base =
    typeof requested === 'number' && Number.isFinite(requested)
      ? Math.floor(requested)
      : Math.floor(fallback);
  return Math.min(Math.max(base, 1), TAVILY_MAX_RESULTS_CAP, batchCap);
}

async function tavilyRequest(
  apiKey: string,
  query: string,
  maxResults: number,
  searchDepth: 'basic' | 'advanced',
  signal: AbortSignal | undefined
): Promise<{ ok: true; data: TavilySearchResponse } | { ok: false; detail: string }> {
  let res: Response;
  let text: string;
  try {
    res = await fetchWithRetry(
      TAVILY_URL,
      {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: searchDepth,
        max_results: Math.min(Math.max(maxResults, 1), TAVILY_MAX_RESULTS_CAP),
        include_answer: true,
        ...(searchDepth === 'advanced' ? { chunks_per_source: 3 } : {}),
      }),
      },
      { signal, headersTimeoutMs: TAVILY_TIMEOUT_MS, timeoutCoversBody: true, maxRetries: 1 }
    );
    text = await res.text();
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : 'network_error' };
  }
  try {
    const data = JSON.parse(text) as TavilySearchResponse;
    if (!res.ok) return { ok: false, detail: `HTTP ${res.status}` };
    return { ok: true, data };
  } catch {
    return { ok: false, detail: `bad_json (${res.status})` };
  }
}

function formatOneQueryBlock(
  queryLabel: string,
  data: TavilySearchResponse,
  excerptBudget: number
): { block: string; urls: string[] } {
  const lines: string[] = [];
  lines.push(`### Query: ${queryLabel}`);

  const ans = typeof data.answer === 'string' ? data.answer.trim() : '';
  if (ans) {
    lines.push(`_Tavily summary:_ ${ans.replace(/\s+/g, ' ')}`, '');
  }

  const hits = Array.isArray(data.results) ? data.results : [];
  const urls: string[] = [];
  let used = 0;
  for (let i = 0; i < hits.length; i++) {
    if (used >= excerptBudget) {
      lines.push(`_(${hits.length - i} more hits omitted here for sizing.)_`);
      break;
    }
    const h = hits[i]!;
    const title = typeof h.title === 'string' && h.title.trim() ? h.title.trim() : '(untitled)';
    const url = typeof h.url === 'string' && h.url.trim() ? h.url.trim() : '';
    if (url && /^https?:\/\//i.test(url) && !urls.includes(url)) urls.push(url);
    const excerptRaw =
      typeof h.content === 'string' && h.content.trim()
        ? h.content.trim().replace(/\s+/g, ' ')
        : '(no excerpt)';
    const excerpt = excerptRaw.length > 520 ? `${excerptRaw.slice(0, 520)}…` : excerptRaw;
    lines.push(`${i + 1}. ${title}${url ? ` — ${url}` : ''}`, `   ${excerpt}`);
    used++;
  }

  if (hits.length === 0) lines.push('_No snippets — try alternate query wording._');

  return { block: lines.join('\n'), urls };
}

/**
 * Tavily-backed web search. Only mounted when dashboard enables Deep research (`clientContext`).
 */
export function buildWebSearchTool(opts?: {
  defaultMaxResults?: number;
  /** Default Tavily depth; Deep research mounts with `advanced`. */
  defaultSearchDepth?: 'basic' | 'advanced';
}): WorkerTool {
  const defaultMaxResults = opts?.defaultMaxResults ?? Math.min(10, TAVILY_MAX_RESULTS_CAP);
  const defaultSearchDepth = opts?.defaultSearchDepth ?? 'basic';

  const tool: WorkerTool = {
    name: 'paper_web_search',
    description:
      'Live public web lookup (dashboard Deep research only). One call may run either a single focused `query` or a parallel **batch** via `queries` (many distinct lookups in one invocation — preferred for exhaustive research). Each query returns structured snippets plus URLs for the assistant Sources line.',
    parametersJsonSchema: schema as unknown as Record<string, unknown>,
    isConcurrencySafe: true,
    inputSchema,
    async execute(ctx, raw) {
      const parsed = inputSchema.safeParse(raw);
      if (!parsed.success) return '<tool_use_error>Invalid query parameters.</tool_use_error>';

      const apiKey = ctx.env.TAVILY_API_KEY?.trim();
      if (!apiKey) {
        return (
          'Web search is not configured (`TAVILY_API_KEY`). ' +
          'Local dev: put it in repo-root `.env`, then restart `@paper/workers` so `scripts/run-worker-with-root-env.mjs` regenerates `apps/workers/.dev.vars`. ' +
          'Deployed Worker: `cd apps/workers && wrangler secret put TAVILY_API_KEY`.'
        );
      }

      const searchDepth =
        parsed.data.search_depth ??
        defaultSearchDepth;

      /** Batch mode */
      const batchQs = parsed.data.queries;
      if (batchQs?.length) {
        const uniq = dedupeNormalizedQueries(batchQs);
        if (uniq.length === 0) {
          return '<tool_use_error>No non-empty queries after deduplication.</tool_use_error>';
        }

        const perQueryMax = adaptivePerQueryMaxResults(
          uniq.length,
          parsed.data.max_results,
          defaultMaxResults
        );

        const header = [
          `## Deep research batch`,
          `_Parallel Tavily lookups: ${uniq.length} queries, depth=${searchDepth}, ≤${perQueryMax} hits each._`,
          '',
        ];

        const allBlocks: string[] = [];
        const globalUrls: string[] = [];
        let budgetRemaining = MAX_TOOL_OUTPUT_CHARS - 8000;

        for (let i = 0; i < uniq.length; i += BATCH_PARALLELISM) {
          if (ctx.signal?.aborted) {
            allBlocks.push('\n_Stopped early: request aborted._');
            break;
          }
          const chunk = uniq.slice(i, i + BATCH_PARALLELISM);
          const settled = await Promise.all(
            chunk.map((q) => tavilyRequest(apiKey, q, perQueryMax, searchDepth, ctx.signal))
          );

          for (let j = 0; j < chunk.length; j++) {
            const qLabel = chunk[j]!;
            const r = settled[j]!;
            if (!r.ok) {
              const errBlock = [`### Query: ${qLabel}`, `_Error: ${r.detail}_`, ''].join('\n');
              if (budgetRemaining - errBlock.length < 200) break;
              allBlocks.push(errBlock);
              budgetRemaining -= errBlock.length;
              continue;
            }
            const excerptsForBlock = uniq.length > 22 ? Math.min(perQueryMax, 5) : perQueryMax;
            const { block, urls } = formatOneQueryBlock(qLabel, r.data, excerptsForBlock);
            for (const u of urls) {
              if (!globalUrls.includes(u)) globalUrls.push(u);
            }
            const piece = `${block}\n\n`;
            if (piece.length > budgetRemaining) {
              const trimmed = `${piece.slice(0, Math.max(budgetRemaining - 80, 0))}\n…[query output trimmed]\n\n`;
              allBlocks.push(trimmed);
              budgetRemaining = 0;
              break;
            }
            allBlocks.push(piece);
            budgetRemaining -= piece.length;
            if (budgetRemaining < 600) break;
          }
          if (budgetRemaining < 600) break;
        }

        const citationSection = [
          '',
          '## Citation URLs (critical)',
          'These are **candidates only**. Before each URL appears in your final `Sources:` line, you MUST run `paper_verify_web_source` for that URL with the exact person/agency/business name you are confirming.',
          'After verification passes (`supported`, or carefully explained `partial` only), use **only those full https URLs** in `Sources:` (comma-separated). Paste verbatim when present:',
          globalUrls.length > 0 ? globalUrls.join(', ') : '_Collect URLs from the hit lines above._',
          '',
          '_If batches were truncated, still verify and cite only URLs you actually relied on._',
        ];

        const out = [...header, ...allBlocks, ...citationSection].join('\n');
        return trimToolText(out);
      }

      /** Single-query mode */
      const query = (parsed.data.query ?? '').trim();
      const maxResults = Math.min(
        Math.max(parsed.data.max_results ?? defaultMaxResults, 1),
        TAVILY_MAX_RESULTS_CAP
      );

      const r = await tavilyRequest(apiKey, query, maxResults, searchDepth, ctx.signal);
      if (!r.ok) {
        return `<tool_use_error>Web search failed: ${r.detail}</tool_use_error>`;
      }

      const lines: string[] = [];

      const ans = typeof r.data.answer === 'string' ? r.data.answer.trim() : '';
      if (ans) {
        lines.push('## Summary snippet', ans, '');
      }

      const hits = Array.isArray(r.data.results) ? r.data.results : [];
      if (hits.length === 0) {
        lines.push('_No snippets returned — try shorter or alternate query._');
        return trimToolText(lines.join('\n'));
      }

      const citationUrls: string[] = [];
      for (const h of hits) {
        const u = typeof h.url === 'string' ? h.url.trim() : '';
        if (u && /^https?:\/\//i.test(u) && !citationUrls.includes(u)) citationUrls.push(u);
      }

      lines.push('## Sources (titles + excerpts)');
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i]!;
        const title = typeof h.title === 'string' && h.title.trim() ? h.title.trim() : '(untitled)';
        const url = typeof h.url === 'string' && h.url.trim() ? h.url.trim() : '';
        const excerpt =
          typeof h.content === 'string' && h.content.trim()
            ? h.content.trim().replace(/\s+/g, ' ')
            : '(no excerpt)';
        lines.push(`${i + 1}. ${title}${url ? ` — ${url}` : ''}`, `   ${excerpt}`);
      }

      lines.push('');
      lines.push(
        '## Citation URLs (critical)',
        'Candidates only — call `paper_verify_web_source` per URL before listing under `Sources:`. Then use **only verified full https URLs** (comma-separated, no shortening to registrable domains alone). Paste verbatim:'
      );
      lines.push(citationUrls.length > 0 ? citationUrls.join(', ') : '_No urls in payload_');

      return trimToolText(lines.join('\n'));
    },
  };
  return tool;
}
