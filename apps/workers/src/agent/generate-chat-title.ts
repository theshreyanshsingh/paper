import type { AgentExecutionContext } from './context';
import type { PaperBindings } from '../types';
import { getOpenRouterJsonHeaders } from '../lib/openrouter-client';
import { fetchWithRetry } from './fetch-retry';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const TITLE_TIMEOUT_MS = 45_000;

const TITLE_SYSTEM = `You name a chat from the user's first message. Reply with one line only: a short title (at most 8 words) describing what they want to discuss. No quotation marks, no markdown, no prefix like "Title:". If unclear, output exactly: none.

If the user's first message is only a simple greeting or acknowledgment (examples: hi, hello, hey, good morning), output exactly this title and nothing else: Greeting from user`;

function isBareGreetingLine(s: string): boolean {
  const t = s
    .trim()
    .toLowerCase()
    .replace(/[!.;]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return false;
  return (
    t === 'hi' ||
    t === 'hey' ||
    t === 'hello' ||
    t === 'yo' ||
    t === 'sup' ||
    t === 'gm' ||
    t === 'good morning' ||
    t === 'good afternoon' ||
    t === 'good evening'
  );
}

function cleanTitleLine(raw: string): string | undefined {
  const line = raw
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return undefined;
  const cleaned = line
    .replace(/^['"\u201c\u201d]+/g, '')
    .replace(/['"\u201c\u201d]+$/g, '')
    .replace(/^\s*title\s*:\s*/i, '')
    .trim();
  if (cleaned.length < 2) return undefined;
  const lo = cleaned.toLowerCase();
  if (lo === 'none' || lo === 'n/a' || lo === 'untitled') return undefined;
  if (isBareGreetingLine(cleaned)) return 'Greeting from user';
  return cleaned.length > 256 ? `${cleaned.slice(0, 253).trim()}…` : cleaned;
}

async function generateAgentChatTitleLlm(
  env: PaperBindings,
  apiKey: string,
  firstMessage: string
): Promise<string | undefined> {

  const t = firstMessage.replace(/\s+/g, ' ').trim();
  if (t.length < 1) return undefined;

  const excerpt = t.length > 2000 ? `${t.slice(0, 2000)}…` : t;
  const model = env.OPENROUTER_TITLE_MODEL?.trim() || 'openai/gpt-4o-mini';

  let res: Response;
  try {
    res = await fetchWithRetry(
      OPENROUTER_URL,
      {
    method: 'POST',
    headers: getOpenRouterJsonHeaders(env, apiKey),
    body: JSON.stringify({
      model,
      max_tokens: 48,
      temperature: 0.35,
      messages: [
        { role: 'system', content: TITLE_SYSTEM },
        { role: 'user', content: `First message:\n\n${excerpt}` },
      ],
    }),
      },
      { headersTimeoutMs: TITLE_TIMEOUT_MS, timeoutCoversBody: true, maxRetries: 1 }
    );
  } catch (err) {
    console.warn('[agent-chat-title] OpenRouter request failed', err);
    return undefined;
  }

  if (!res.ok) {
    // A refused workspace key also fails the main turn, which shows the reason; fall back here.
    console.warn('[agent-chat-title] OpenRouter error', res.status);
    return undefined;
  }

  let data: { choices?: Array<{ message?: { content?: string | null } }> };
  try {
    data = (await res.json()) as typeof data;
  } catch (err) {
    console.warn('[agent-chat-title] bad OpenRouter response body', err);
    return undefined;
  }
  const raw = data.choices?.[0]?.message?.content;
  if (raw == null || typeof raw !== 'string') return undefined;

  return cleanTitleLine(raw);
}

function deriveFallbackTitle(seed: string): string | undefined {
  const t = seed.replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  const one = t.split('\n')[0]!.slice(0, 72).trim();
  if (!one) return undefined;
  if (isBareGreetingLine(one)) return 'Greeting from user';
  const cap = one.charAt(0).toUpperCase() + one.slice(1);
  return cap.length > 256 ? `${cap.slice(0, 253).trimEnd()}…` : cap;
}

/**
 * If this thread still has no title, generate one from the first user message (OpenRouter) and persist.
 * Safe to call multiple times — updates only when `title IS NULL`. Root threads only (`depth === 0`).
 */
export async function maybeGenerateAgentThreadTitleAfterFirstMessage(
  ctx: AgentExecutionContext,
  firstUserText: string
): Promise<string | null> {
  if (ctx.depth !== 0) return null;

  const row = await ctx.db
    .prepare(
      `SELECT title FROM agent_threads WHERE id = ?1 AND workspace_id = ?2 AND created_by_user_id = ?3`
    )
    .bind(ctx.threadId, ctx.workspaceId, ctx.d1UserId)
    .first<{ title: string | null }>();

  if (!row || row.title != null) return null;

  /** Avoid a full OpenRouter round-trip when the first line is only “hi” / “hello” (title is deterministic). */
  const instant = deriveFallbackTitle(firstUserText);
  if (instant && isBareGreetingLine(firstUserText.replace(/\s+/g, ' ').trim().split('\n')[0] ?? '')) {
    const now = Math.floor(Date.now() / 1000);
    await ctx.db
      .prepare(
        `UPDATE agent_threads SET title = ?1, updated_at = ?2
         WHERE id = ?3 AND workspace_id = ?4 AND created_by_user_id = ?5 AND title IS NULL`
      )
      .bind(instant, now, ctx.threadId, ctx.workspaceId, ctx.d1UserId)
      .run();
    return instant;
  }

  const titleFromLlm = await generateAgentChatTitleLlm(ctx.env, ctx.openRouterKey.apiKey, firstUserText);
  const title = (titleFromLlm?.trim() || deriveFallbackTitle(firstUserText) || '').trim();
  if (!title) return null;

  const now = Math.floor(Date.now() / 1000);
  await ctx.db
    .prepare(
      `UPDATE agent_threads SET title = ?1, updated_at = ?2
       WHERE id = ?3 AND workspace_id = ?4 AND created_by_user_id = ?5 AND title IS NULL`
    )
    .bind(title, now, ctx.threadId, ctx.workspaceId, ctx.d1UserId)
    .run();
  return title;
}
