import { getOpenRouterBaseUrl, getOpenRouterJsonHeaders } from './openrouter-client';

/**
 * OpenRouter exposes an OpenAI-compatible API. Embeddings: https://openrouter.ai/docs
 * Only OpenRouter is used for LLM/embeddings in this monorepo (no direct OpenAI/Anthropic keys in app code).
 */
export async function embedTextOpenRouter(text: string): Promise<number[]> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    throw new Error('OPENROUTER_API_KEY is required for embeddings');
  }
  const model = process.env.OPENROUTER_EMBEDDING_MODEL ?? 'openai/text-embedding-3-small';
  const base = getOpenRouterBaseUrl();
  const res = await fetch(`${base}/embeddings`, {
    method: 'POST',
    headers: {
      ...getOpenRouterJsonHeaders(),
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({ model, input: text }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`OpenRouter embeddings ${res.status}: ${err}`);
  }
  const j = (await res.json()) as { data: { embedding: number[] }[] };
  const v = j.data[0]?.embedding;
  if (!v?.length) {
    throw new Error('OpenRouter: empty embedding');
  }
  return v;
}
