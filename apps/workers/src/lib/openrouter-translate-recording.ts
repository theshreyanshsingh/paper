import type { PaperBindings } from '../types';
import { z } from 'zod';
import { getOpenRouterJsonHeaders } from './openrouter-client';
import { throwIfWorkspaceKeyRejected, type OpenRouterCredential } from './workspace-ai-key';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

const responseSchema = z.object({
  title: z.string().nullable().optional(),
  summaryMarkdown: z.string(),
  segmentTexts: z.array(
    z.object({
      sequence: z.number().int().min(0),
      text: z.string(),
    })
  ),
});

export type CanonicalSegment = {
  id: string;
  sequence: number;
  startMs: number;
  endMs: number;
  text: string;
  speakerLabel: string | null;
  sttModel?: string | null;
  createdAt?: number;
};

function stripJsonFence(raw: string): string {
  let t = raw.trim();
  if (t.startsWith('```')) {
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  }
  return t.trim();
}

function canonicalSummaryForTranslate(input: {
  summaryMarkdown: string | null;
  aiSummaryMarkdown: string | null;
  transcriptBullets: string;
}): string {
  const saved = input.summaryMarkdown?.trim();
  if (saved) return saved;
  const fromAi = input.aiSummaryMarkdown?.trim();
  if (fromAi) return fromAi;
  return input.transcriptBullets;
}

function buildTranscriptBullets(segments: CanonicalSegment[]): string {
  if (segments.length === 0) return '';
  return segments.map((s) => `- ${s.text.replace(/\n+/g, ' ').trim()}`).join('\n');
}

export function effectiveSourceSummaryMarkdown(input: {
  summaryMarkdown: string | null;
  aiSummaryMarkdown: string | null;
  segments: CanonicalSegment[];
}): string {
  return canonicalSummaryForTranslate({
    summaryMarkdown: input.summaryMarkdown,
    aiSummaryMarkdown: input.aiSummaryMarkdown,
    transcriptBullets: buildTranscriptBullets(input.segments),
  });
}

/** Segments per model call, and a text budget per call, so long meetings are translated in full. */
const SEGMENTS_PER_CHUNK = 150;
const CHUNK_TEXT_CHARS = 24_000;
const CHUNK_CONCURRENCY = 3;

const segmentsOnlySchema = z.object({
  segmentTexts: responseSchema.shape.segmentTexts,
});

function chunkSegments(segments: CanonicalSegment[]): CanonicalSegment[][] {
  const chunks: CanonicalSegment[][] = [];
  let cur: CanonicalSegment[] = [];
  let chars = 0;
  for (const s of segments) {
    if (cur.length > 0 && (cur.length >= SEGMENTS_PER_CHUNK || chars + s.text.length > CHUNK_TEXT_CHARS)) {
      chunks.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(s);
    chars += s.text.length;
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

async function callTranslateModel(
  env: PaperBindings,
  credential: OpenRouterCredential,
  model: string,
  system: string,
  payload: unknown
): Promise<unknown> {
  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: getOpenRouterJsonHeaders(env, credential.apiKey),
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 32_768,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(payload) },
      ],
    }),
  });

  await throwIfWorkspaceKeyRejected(credential, res);
  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`OpenRouter translate failed (${res.status}): ${rawText.slice(0, 900)}`);
  }

  const json = JSON.parse(rawText) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('OpenRouter translate: empty model content');
  }
  try {
    return JSON.parse(stripJsonFence(content));
  } catch (e) {
    throw new Error(
      `OpenRouter translate: invalid JSON (${e instanceof Error ? e.message : String(e)}). Snippet: ${content.slice(0, 240)}`
    );
  }
}

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new Error(`OpenRouter translate: unexpected JSON shape (${r.error.message.slice(0, 300)})`);
  }
  return r.data;
}

/**
 * Translates title, summary and every transcript segment. The first model call carries the title,
 * summary and the first segment chunk; the remaining chunks are segment-only calls (a few in
 * parallel), so the transcript is never cut off by one call's output budget.
 *
 * `credential` is the recording workspace's key (see `resolveOpenRouterKey`); a refused workspace
 * key throws `OpenRouterKeyRejectedError`.
 */
export async function translateRecordingLocale(env: PaperBindings, credential: OpenRouterCredential, opts: {
  targetLanguageLabel: string;
  title: string | null;
  summaryMarkdown: string | null;
  aiSummaryMarkdown: string | null;
  segments: CanonicalSegment[];
}): Promise<{ title: string | null; summaryMarkdown: string; segments: CanonicalSegment[] }> {
  const model =
    env.OPENROUTER_TITLE_MODEL?.trim() ||
    env.OPENROUTER_FOLLOWUPS_MODEL?.trim() ||
    'openai/gpt-4o-mini';

  /** No saved summary: the summary is the transcript as bullets, rebuilt from the translated segments. */
  const savedSummary = opts.summaryMarkdown?.trim() || opts.aiSummaryMarkdown?.trim() || '';
  const chunks = chunkSegments(opts.segments);
  const [firstChunk = [], ...restChunks] = chunks;

  const keepRules = `- Do not translate timestamps, URLs, email addresses, or proper names when they should stay unchanged.`;
  const segmentRule = `- segmentTexts: for each input segments[].sequence, provide translated spoken text only in ${opts.targetLanguageLabel}. Include every sequence number from the input; do not add or remove segments.`;

  const fullSystem = `You translate meeting content. Reply with JSON only, no markdown fences, no commentary.
Schema:
{"title":string|null,"summaryMarkdown":string,"segmentTexts":[{"sequence":number,"text":string}]}
Rules:
- title: translate the meeting title for ${opts.targetLanguageLabel}, or null if the input title is empty.
- summaryMarkdown: translate the full meeting summary markdown; preserve headings, bullets, and structure; translate all human-readable text into ${opts.targetLanguageLabel}. If the input summaryMarkdown is empty, return an empty string.
${segmentRule}
${keepRules}`;

  const segmentsSystem = `You translate meeting transcript segments. Reply with JSON only, no markdown fences, no commentary.
Schema:
{"segmentTexts":[{"sequence":number,"text":string}]}
Rules:
${segmentRule}
${keepRules}`;

  const toPayloadSegments = (chunk: CanonicalSegment[]) => chunk.map((s) => ({ sequence: s.sequence, text: s.text }));

  const head = parseOrThrow(
    responseSchema,
    await callTranslateModel(env, credential, model, fullSystem, {
      title: opts.title ?? '',
      summaryMarkdown: savedSummary,
      segments: toPayloadSegments(firstChunk),
    })
  );

  const textBySeq = new Map<number, string>();
  for (const row of head.segmentTexts) {
    textBySeq.set(row.sequence, row.text);
  }

  for (let i = 0; i < restChunks.length; i += CHUNK_CONCURRENCY) {
    const batch = restChunks.slice(i, i + CHUNK_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (chunk) =>
        parseOrThrow(
          segmentsOnlySchema,
          await callTranslateModel(env, credential, model, segmentsSystem, { segments: toPayloadSegments(chunk) })
        )
      )
    );
    for (const r of results) {
      for (const row of r.segmentTexts) {
        textBySeq.set(row.sequence, row.text);
      }
    }
  }

  const segmentsOut: CanonicalSegment[] = opts.segments.map((s) => ({
    ...s,
    text: textBySeq.has(s.sequence) ? textBySeq.get(s.sequence)! : s.text,
  }));

  let titleOut: string | null = opts.title?.trim() ? opts.title.trim() : null;
  if (head.title !== undefined && head.title !== null && head.title.trim().length > 0) {
    titleOut = head.title.trim();
  }

  const summaryOut = savedSummary ? head.summaryMarkdown.trim() : buildTranscriptBullets(segmentsOut);

  return {
    title: titleOut,
    summaryMarkdown: summaryOut,
    segments: segmentsOut,
  };
}
