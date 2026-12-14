import { getOpenRouterBaseUrl, getOpenRouterJsonHeaders } from './openrouter-client';
import { errorForResponse, fetchRetry } from './http';
import { throwIfOpenRouterKeyRejected, type OpenRouterCredential } from './openrouter-key';

/** Transcripts up to this size go to the model in one call; longer ones are summarized in chunks. */
const MAX_INPUT_CHARS = 100_000;
/** Chunk size for the map step (line-aligned), comfortably inside the model context. */
const CHUNK_CHARS = 60_000;
const MAP_CONCURRENCY = 3;
/** Per-attempt timeout; an 8k-token completion can take a couple of minutes. */
const LLM_TIMEOUT_MS = 180_000;
const LLM_ATTEMPTS = 3;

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

/** Map step for long meetings: notes per consecutive chunk, combined by the `SYSTEM` prompt. */
const CHUNK_SYSTEM = `You take notes on one consecutive part of a longer meeting transcript. Lines start with [m:ss] timestamps measured from the start of the whole meeting. Write concise markdown notes for this part only:
- the topics discussed, each with its timestamp in parentheses, e.g. (12:40); name speakers when clear
- every action item (owner if known, task, timing)
- every decision or conclusion
Keep the original timestamps. Do not invent anything that is not in the transcript. Output only the notes.`;

type ChatMessage = { role: 'system' | 'user'; content: string };

/** One chat completion with timeout + retries; throws Retryable/Permanent errors on failure. */
async function chatCompletion(
  credential: OpenRouterCredential,
  model: string,
  messages: ChatMessage[],
  maxTokens: number
): Promise<string> {
  const res = await fetchRetry(
    `${getOpenRouterBaseUrl()}/chat/completions`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential.apiKey}`, ...getOpenRouterJsonHeaders() },
      body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.35, messages }),
    },
    { timeoutMs: LLM_TIMEOUT_MS, attempts: LLM_ATTEMPTS, baseDelayMs: 2_000, label: 'OpenRouter summary' }
  );
  await throwIfOpenRouterKeyRejected(credential, res);
  if (!res.ok) {
    throw await errorForResponse('OpenRouter summary', res);
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
  const raw = data.choices?.[0]?.message?.content;
  return typeof raw === 'string' ? raw.trim() : '';
}

/** Line-aligned chunks of at most `maxChars` (a single longer line is split hard). */
export function splitTranscriptIntoChunks(text: string, maxChars = CHUNK_CHARS): string[] {
  const pieces = text.split('\n').flatMap((line) => {
    if (line.length <= maxChars) return [line];
    const parts: string[] = [];
    for (let i = 0; i < line.length; i += maxChars) parts.push(line.slice(i, i + maxChars));
    return parts;
  });
  const chunks: string[] = [];
  let cur = '';
  for (const p of pieces) {
    if (cur && cur.length + 1 + p.length > maxChars) {
      chunks.push(cur);
      cur = p;
    } else {
      cur = cur ? `${cur}\n${p}` : p;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/** Map: notes per chunk (a few at a time). Reduce input: the notes in meeting order. */
async function notesForLongTranscript(credential: OpenRouterCredential, model: string, t: string): Promise<string> {
  const chunks = splitTranscriptIntoChunks(t);
  console.log('[recording-summary-llm] long transcript: summarizing in chunks', { chars: t.length, chunks: chunks.length });
  const notes: string[] = new Array<string>(chunks.length).fill('');
  let cursor = 0;
  const worker = async () => {
    while (cursor < chunks.length) {
      const i = cursor++;
      notes[i] = await chatCompletion(
        credential,
        model,
        [
          { role: 'system', content: CHUNK_SYSTEM },
          { role: 'user', content: `Part ${i + 1} of ${chunks.length} of the meeting transcript:\n\n${chunks[i]}` },
        ],
        2_048
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAP_CONCURRENCY, chunks.length) }, worker));
  let joined = notes.map((n, i) => `### Part ${i + 1} of ${chunks.length}\n\n${n || '(no notes)'}`).join('\n\n');
  if (joined.length > MAX_INPUT_CHARS) {
    // Only for extremely long captures (~14 h+): keep every part's head rather than dropping the tail.
    console.warn('[recording-summary-llm] chunk notes exceed input cap; trimming each part', joined.length);
    const per = Math.floor(MAX_INPUT_CHARS / chunks.length) - 40;
    joined = notes.map((n, i) => `### Part ${i + 1} of ${chunks.length}\n\n${(n || '(no notes)').slice(0, per)}`).join('\n\n');
  }
  return (
    `These are notes on ${chunks.length} consecutive parts of one long meeting, in order (not the raw transcript). ` +
    `Write the document for the whole meeting from them.\n\n${joined}`
  );
}

/**
 * OpenRouter (same key as STT: the recording workspace's, see `openrouter-key`). Returns undefined
 * if there is no key or too little text; throws (after retries) if the model call fails, so the
 * caller can log and publish without. A refused workspace key throws `OpenRouterKeyRejectedError`.
 */
export async function generateRecordingAiSummaryLlm(
  transcriptForModel: string,
  credential: OpenRouterCredential | null
): Promise<string | undefined> {
  // Keep line breaks: the input is `[m:ss] text` lines.
  const t = transcriptForModel.replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  if (t.length < 30) {
    return undefined;
  }
  if (!credential) {
    console.warn('[recording-summary-llm] skip (OPENROUTER_API_KEY not set)');
    return undefined;
  }
  const model =
    process.env.OPENROUTER_SUMMARY_MODEL?.trim() ||
    process.env.OPENROUTER_TITLE_MODEL?.trim() ||
    'openai/gpt-4o-mini';
  const user = t.length > MAX_INPUT_CHARS ? await notesForLongTranscript(credential, model, t) : `Transcript:\n\n${t}`;
  const out = await chatCompletion(
    credential,
    model,
    [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: user },
    ],
    8_192
  );
  if (out.length < 20) {
    return undefined;
  }
  return out.length > 1_000_000 ? out.slice(0, 999_997) + '…' : out;
}
