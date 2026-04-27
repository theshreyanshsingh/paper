import { getOpenRouterBaseUrl, getOpenRouterJsonHeaders } from './openrouter-client';

const MAX_INPUT_CHARS = 100_000;

const SYSTEM = `You are a meeting notes assistant. From the full transcript, produce exactly one markdown document. Output only markdown. No JSON, no code fences around the document.

You MUST use these four top-level ## headings, in this exact order (use these English labels only):

## General summary
- This section is prose only. Write one or two short paragraphs (no bullet lists in this section) that state what the meeting was about, who was involved if clear, and the overall outcome or purpose.
- Do not use bullets or tables under ## General summary. If the transcript is very thin, still write at least one short paragraph and note limitations in plain sentences.

## Main topics
- After the General summary, cover the substantive discussion: use bullet points, and/or ### subheadings with paragraphs under each, as needed.
- Add timestamps in parentheses when helpful, e.g. (0:12) or (2:51). Name speakers when clear.
- If there is almost nothing to list, one short paragraph is enough.

## Action items
- Use a GitHub-flavored markdown table with exactly two columns and these headers: Owner | Task
- The line after the header row is: | --- | --- |
- The Owner is a name, role, or "Unassigned" if unknown. The Task is the follow-up, optionally with timing.
- You MUST still include this section: if there are no action items, use one data row: | — | *No follow-ups were identified* |

## Key decisions
- List or briefly describe decisions, agreements, or conclusions reached (bullets and/or short paragraphs). This section comes after Action items. If there were none, write one sentence, e.g. *No explicit decisions were captured.*

Do not add any other top-level ## headings. Do not use a single # title line at the start.`;

/**
 * OpenRouter (same key as STT). Returns undefined if the key is missing or the call fails.
 */
export async function generateRecordingAiSummaryLlm(transcriptForModel: string): Promise<string | undefined> {
  const t = transcriptForModel.replace(/\s+/g, ' ').trim();
  if (t.length < 30) {
    return undefined;
  }
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    console.warn('[recording-summary-llm] skip (OPENROUTER_API_KEY not set)');
    return undefined;
  }
  const model =
    process.env.OPENROUTER_SUMMARY_MODEL?.trim() ||
    process.env.OPENROUTER_TITLE_MODEL?.trim() ||
    'openai/gpt-4o-mini';
  const excerpt = t.length > MAX_INPUT_CHARS ? `${t.slice(0, MAX_INPUT_CHARS)}…` : t;
  const res = await fetch(`${getOpenRouterBaseUrl()}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, ...getOpenRouterJsonHeaders() },
    body: JSON.stringify({
      model,
      max_tokens: 8_192,
      temperature: 0.35,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `Transcript:\n\n${excerpt}` },
      ],
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    console.warn('[recording-summary-llm] OpenRouter error', res.status, err.slice(0, 500));
    return undefined;
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
  const raw = data.choices?.[0]?.message?.content;
  if (raw == null || typeof raw !== 'string') {
    return undefined;
  }
  const out = raw.trim();
  if (out.length < 20) {
    return undefined;
  }
  return out.length > 1_000_000 ? out.slice(0, 999_997) + '…' : out;
}
