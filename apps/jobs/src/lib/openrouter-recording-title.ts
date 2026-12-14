import { getOpenRouterBaseUrl, getOpenRouterJsonHeaders } from './openrouter-client';
import { throwIfOpenRouterKeyRejected, type OpenRouterCredential } from './openrouter-key';

const MAX_TRANSCRIPT_CHARS = 12_000;

const SYSTEM = `You name meetings from transcript excerpts. Reply with one line only: a short, human title (at most 10 words) describing what the meeting or conversation is about. No quotation marks, no markdown, no prefix like "Title:". If there is not enough to infer a name, output exactly: none`;

/**
 * Produces a display title for a recording when the user did not set one.
 * Uses the same OpenRouter key as STT/embedding (the recording workspace's, see `openrouter-key`).
 * Returns undefined if there is no key or the call fails; throws `OpenRouterKeyRejectedError` when
 * OpenRouter refuses the workspace's own key.
 */
export async function generateRecordingTitleLlm(
  transcript: string,
  credential: OpenRouterCredential | null
): Promise<string | undefined> {
  const t = transcript.replace(/\s+/g, ' ').trim();
  if (t.length < 20) {
    return undefined;
  }
  if (!credential) {
    console.warn('[recording-title-llm] skip (OPENROUTER_API_KEY not set)');
    return undefined;
  }
  const apiKey = credential.apiKey;
  const model =
    process.env.OPENROUTER_TITLE_MODEL?.trim() ||
    'openai/gpt-4o-mini';
  const excerpt = t.length > MAX_TRANSCRIPT_CHARS ? `${t.slice(0, MAX_TRANSCRIPT_CHARS)}…` : t;
  const user = `Transcript excerpt:\n\n${excerpt}\n\nSingle-line title only.`;
  const res = await fetch(`${getOpenRouterBaseUrl()}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, ...getOpenRouterJsonHeaders() },
    body: JSON.stringify({
      model,
      max_tokens: 64,
      temperature: 0.3,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: user },
      ],
    }),
  });
  await throwIfOpenRouterKeyRejected(credential, res);
  if (!res.ok) {
    const err = await res.text();
    console.warn('[recording-title-llm] OpenRouter error', res.status, err.slice(0, 500));
    return undefined;
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
  const raw = data.choices?.[0]?.message?.content;
  if (raw == null || typeof raw !== 'string') {
    return undefined;
  }
  const line = raw
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) {
    return undefined;
  }
  const cleaned = line
    .replace(/^['"\u201c\u201d]+/g, '')
    .replace(/['"\u201c\u201d]+$/g, '')
    .replace(/^\s*title\s*:\s*/i, '')
    .trim();
  if (cleaned.length < 2) {
    return undefined;
  }
  const lo = cleaned.toLowerCase();
  if (lo === 'none' || lo === 'n/a' || lo === 'untitled') {
    return undefined;
  }
  return cleaned.length > 512 ? cleaned.slice(0, 509).trim() + '…' : cleaned;
}
