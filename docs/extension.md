# Chrome extension (MV3)

## Build

From the repo root (Bun is the default package manager):

```bash
bun install
bun run build --filter=@paper/extension
# or from repo root after `bun run build` (turbo builds all)
```

The loadable output is `apps/extension/dist/` (Vite places `app/popup/index.html` and the service worker, content script, `inpage.js`, and chunks there; `manifest.json` is copied into `dist` on build).

## No Chrome toolbar “popup square”

`manifest.json` **must not** set `action.default_popup`. The extension action only toggles an **in-page** side sheet (`inpage.js` injected into the active tab). If you still see the old white bubble attached to the toolbar, you are loading a **stale** unpacked folder or a different build: remove the extension from `chrome://extensions`, run `bun run build --filter=@paper/extension`, then **Load unpacked** on `apps/extension/dist` again.

## Look and feel (marketing parity)

The UI (popup HTML bundle + in-page inject) uses the same **light** direction as `apps/web` marketing: **Instrument Sans** / **Instrument Serif** (Google Fonts), white surface, neutral borders, and step **kicker** pills similar to `lib/marketing.ts`. Shared color names live in `packages/shared` as `paperBranding` / `paperUiCopy`. Styles: `apps/extension/app/popup/popup.css`. The manifest sets `content_security_policy` so extension pages can load fonts from `fonts.googleapis.com` / `fonts.gstatic.com`.

## Install in Chrome

1. Open **Chrome** → **Settings** → **Extensions** (or visit `chrome://extensions`).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked**.
4. Select the **`dist`** directory:  
   `…/your-clone/apps/extension/dist`  
   (not the repo root and not the `apps/extension` folder that contains `src`).

After code changes, run `bun run build --filter=@paper/extension` again, then on `chrome://extensions` click **Reload** on Paper.

## First-run flow

1. **App URL** — Save the Paper web origin (e.g. `http://localhost:3000`).
2. **Sign in** — Open Paper in a tab, sign in, then in the extension click **I’m signed in — continue** (the extension only stores a local “signed in” flag; real auth is the web app session cookie on that origin).
3. **Recording mode** — **Audio only** (tab audio) or **Video and audio** (tab capture with video + audio for Meet/Teams/Zoom web tabs).
4. **Start capture** — A meeting tab must be open. Capture uses the Chrome `tabCapture` API; uploads to R2 are done by the server pipeline, not the extension yet.

## Permissions

`manifest.json` includes `http://localhost:3000/*` and `http://127.0.0.1:3000/*` for opening login. For a deployed app, add your production `https://` origin to `host_permissions` and adjust the default app URL in the popup.

## Architecture (how it fits the backend)

- **Extension** — UI + `tabCapture` in the service worker; optional later: offscreen `MediaRecorder`, presigned **PUT** to R2, and **SSE/WebSocket** to Workers for transcript + agent.
- **Web app (Next.js)** — Sign-in, org/workspace, meeting metadata; same browser profile shares cookies with the extension’s “Open sign in” flow.
- **Cloudflare Workers** — HTTP API, **SSE** transcript stream, future **R2** presign + finalize; D1 for rows; CORS for your extension and web origins.
- **Postgres (pgvector)** — Embeddings and checkpoints; **jobs** (Node/Bun) consume Redis, call **OpenRouter**, write vectors.
- **R2** — Raw meeting audio/video objects once upload is wired from extension or jobs.

Data flows: **meeting tab → capture stream → (future) encoded chunks → R2**; **STT/segments → D1**; **text → embed job → OpenRouter → Postgres**; **agent** reads D1 + pgvector through Workers and jobs as those pieces land.

See also: [`docs/api/streaming.md`](api/streaming.md), [`docs/database.md`](database.md), [`docs/openrouter.md`](openrouter.md).
