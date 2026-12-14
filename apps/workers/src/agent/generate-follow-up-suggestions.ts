import type { PaperBindings } from '../types';
import { getOpenRouterJsonHeaders } from '../lib/openrouter-client';
import { throwIfWorkspaceKeyRejected, type OpenRouterCredential } from '../lib/workspace-ai-key';
import { fetchWithRetry } from './fetch-retry';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const FOLLOW_UP_TIMEOUT_MS = 45_000;

/** Keep aligned with `@/lib/derive-follow-up-questions` FOLLOW_UP_MAX in the web app. */
export const FOLLOW_UP_SUGGESTIONS_COUNT = 5;

function buildFollowUpSystemPrompt(n: number): string {
  return `You propose follow-up chat prompts after an assistant replied in Paper (meetings, notes, and sometimes web-grounded research).

Reply with ONE JSON object only (no prose, no markdown fences) with exactly this shape:
{"questions":["...","...",...]}

Array rules:
- Exactly ${n} strings.
- Each: one concise question the user might tap to continue; 14–260 characters; normal spelling and grammar.
- Infer intent from sloppy user wording—do NOT copy incidental typos or phonetic gibberish from the user's message into your questions unless those strings are clearly proper nouns/brands they care about.
- Ground every question in the assistant's substantive claims; vary angles (verify, caveat, drill-down, comparison, stakeholder impact, methodology, chronology/recency when relevant).
- Avoid meta ("why did you", "explain your reasoning"), filler, numbering inside strings, bullets, markdown, emoji.
- Strings must not repeat the same idea.`;
}

function normalizeSuggestedQuestions(raw: string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let s of raw) {
    s = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
    if (s.length < 14 || s.length > 520) continue;
    const low = s.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Produce follow-up questions via OpenRouter (non-stream). Model precedence:
 * OPENROUTER_FOLLOWUPS_MODEL → OPENROUTER_TITLE_MODEL → gpt-4o-mini.
 * Returns undefined on failure; throws `OpenRouterKeyRejectedError` when a workspace key is refused.
 */
export async function generateFollowUpSuggestionsLlm(params: {
  env: PaperBindings;
  credential: OpenRouterCredential;
  lastUserMessage: string;
  lastAssistantMessage: string;
}): Promise<string[] | undefined> {
  const apiKey = params.credential.apiKey;

  const u = params.lastUserMessage.replace(/\s+/g, ' ').trim().slice(0, 6000);
  const a = params.lastAssistantMessage.replace(/\s+/g, ' ').trim().slice(0, 20_000);
  if (!a) return undefined;

  const model =
    params.env.OPENROUTER_FOLLOWUPS_MODEL?.trim() ||
    params.env.OPENROUTER_TITLE_MODEL?.trim() ||
    'openai/gpt-4o-mini';

  const n = FOLLOW_UP_SUGGESTIONS_COUNT;
  let res: Response;
  try {
    res = await fetchWithRetry(
      OPENROUTER_URL,
      {
    method: 'POST',
    headers: getOpenRouterJsonHeaders(params.env, apiKey),
    body: JSON.stringify({
      model,
      /** Short JSON burst — keeps follow-up turnaround low */
      max_tokens: 448,
      temperature: 0.35,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: buildFollowUpSystemPrompt(n) },
        {
          role: 'user',
          content: `User message:\n${u.length ? u : '(empty)'}\n\nAssistant reply:\n${a}`,
        },
      ],
    }),
      },
      { headersTimeoutMs: FOLLOW_UP_TIMEOUT_MS, timeoutCoversBody: true, maxRetries: 1 }
    );
  } catch (err) {
    console.warn('[follow-up-suggestions] OpenRouter request failed', err);
    return undefined;
  }

  await throwIfWorkspaceKeyRejected(params.credential, res);
  if (!res.ok) {
    console.warn('[follow-up-suggestions] OpenRouter error', res.status);
    return undefined;
  }

  let data: { choices?: Array<{ message?: { content?: string | null } }> };
  try {
    data = (await res.json()) as typeof data;
  } catch (err) {
    console.warn('[follow-up-suggestions] bad OpenRouter response body', err);
    return undefined;
  }
  const content = data.choices?.[0]?.message?.content;
  if (content == null || typeof content !== 'string') return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(content) as unknown;
  } catch {
    return undefined;
  }
  const rec = parsed as { questions?: unknown };
  const arr = Array.isArray(rec?.questions) ? rec.questions : null;
  if (!arr) return undefined;
  const strs = arr.filter((x): x is string => typeof x === 'string');
  const out = normalizeSuggestedQuestions(strs, n);
  return out.length > 0 ? out : undefined;
}
