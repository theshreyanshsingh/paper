import type { PaperBindings } from '../types';
import { z } from 'zod';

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

export async function translateRecordingLocale(env: PaperBindings, opts: {
  targetLanguageLabel: string;
  title: string | null;
  summaryMarkdown: string | null;
  aiSummaryMarkdown: string | null;
  segments: CanonicalSegment[];
}): Promise<{ title: string | null; summaryMarkdown: string; segments: CanonicalSegment[] }> {
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not configured');
  }

  const model =
    env.OPENROUTER_TITLE_MODEL?.trim() ||
    env.OPENROUTER_FOLLOWUPS_MODEL?.trim() ||
    'openai/gpt-4o-mini';

  const sourceSummary = effectiveSourceSummaryMarkdown({
    summaryMarkdown: opts.summaryMarkdown,
    aiSummaryMarkdown: opts.aiSummaryMarkdown,
    segments: opts.segments,
  });

  const payload = {
    title: opts.title ?? '',
    summaryMarkdown: sourceSummary,
    segments: opts.segments.map((s) => ({
      sequence: s.sequence,
      text: s.text,
    })),
  };

  const system = `You translate meeting content. Reply with JSON only, no markdown fences, no commentary.
Schema:
{"title":string|null,"summaryMarkdown":string,"segmentTexts":[{"sequence":number,"text":string}]}
Rules:
- title: translate the meeting title for ${opts.targetLanguageLabel}, or null if the input title is empty.
- summaryMarkdown: translate the full meeting summary markdown; preserve headings, bullets, and structure; translate all human-readable text into ${opts.targetLanguageLabel}.
- segmentTexts: for each input segments[].sequence, provide translated spoken text only in ${opts.targetLanguageLabel}. Include every sequence number from the input; do not add or remove segments.
- Do not translate timestamps, URLs, email addresses, or proper names when they should stay unchanged.`;

  const user = JSON.stringify(payload);

  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': env.PAPER_APP_URL ?? 'http://localhost:3000',
      'X-Title': 'Paper',
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 32_768,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });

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

  let parsed: z.infer<typeof responseSchema>;
  try {
    const stripped = stripJsonFence(content);
    parsed = responseSchema.parse(JSON.parse(stripped));
  } catch (e) {
    throw new Error(
      `OpenRouter translate: invalid JSON (${e instanceof Error ? e.message : String(e)}). Snippet: ${content.slice(0, 240)}`
    );
  }

  const textBySeq = new Map<number, string>();
  for (const row of parsed.segmentTexts) {
    textBySeq.set(row.sequence, row.text);
  }

  const segmentsOut: CanonicalSegment[] = opts.segments.map((s) => ({
    ...s,
    text: textBySeq.has(s.sequence) ? textBySeq.get(s.sequence)! : s.text,
  }));

  let titleOut: string | null = opts.title?.trim() ? opts.title.trim() : null;
  if (parsed.title !== undefined && parsed.title !== null && parsed.title.trim().length > 0) {
    titleOut = parsed.title.trim();
  }

  return {
    title: titleOut,
    summaryMarkdown: parsed.summaryMarkdown.trim(),
    segments: segmentsOut,
  };
}
