import { getOpenRouterBaseUrl, getOpenRouterJsonHeaders } from './openrouter-client';
import { throwIfOpenRouterKeyRejected, type OpenRouterCredential } from './openrouter-key';

/**
 * OpenRouter exposes an OpenAI-compatible API. Embeddings: https://openrouter.ai/docs
 * Only OpenRouter is used for LLM/embeddings in this monorepo (no direct OpenAI/Anthropic keys in app code).
 * `credential` comes from `resolveOpenRouterCredential(workspaceId)`; a refused workspace key throws a
 * permanent `OpenRouterKeyRejectedError`, other failures keep throwing a plain (retried) error.
 */
export async function embedTextOpenRouter(text: string, credential: OpenRouterCredential): Promise<number[]> {
  const model = process.env.OPENROUTER_EMBEDDING_MODEL ?? 'openai/text-embedding-3-small';
  const base = getOpenRouterBaseUrl();
  const res = await fetch(`${base}/embeddings`, {
    method: 'POST',
    headers: {
      ...getOpenRouterJsonHeaders(),
      Authorization: `Bearer ${credential.apiKey}`,
    },
    body: JSON.stringify({ model, input: text }),
  });
  await throwIfOpenRouterKeyRejected(credential, res);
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
