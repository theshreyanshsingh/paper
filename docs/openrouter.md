# OpenRouter in Paper

Jobs use a single **OpenAI-compatible** base URL (`OPENROUTER_BASE_URL`, default `https://openrouter.ai/api/v1`) and **`OPENROUTER_API_KEY`**.

A workspace can bring its own OpenRouter key (**Settings → AI settings**); its AI work then runs on that key instead of `OPENROUTER_API_KEY`. See [Bring your own OpenRouter key](configuration.md#bring-your-own-openrouter-key).

## Attribution headers

OpenRouter expects optional headers for [rankings and analytics](https://openrouter.ai/docs#request-headers):

| Header         | Purpose                         | Environment variables (first match wins for referer) |
| -------------- | ------------------------------- | ---------------------------------------------------- |
| `HTTP-Referer` | Public URL of your app or site  | `OPENROUTER_HTTP_REFERER` → `OPENROUTER_APP_URL` → `PAPER_APP_URL` → `NEXT_PUBLIC_APP_URL` → repo fallback |
| `X-Title`      | Short app name in OpenRouter UI | `OPENROUTER_X_TITLE` (default: `Paper`)              |

The shared implementation lives in `apps/jobs/src/lib/openrouter-client.ts` and is used by the embeddings call in `openrouter-embed.ts`. When you add chat/completions in Workers or jobs, merge `getOpenRouterJsonHeaders()` with `Authorization: Bearer <key>` the same way.

**Production:** set `OPENROUTER_HTTP_REFERER` to your real `https://…` product URL (or set `OPENROUTER_APP_URL` to the same value).
