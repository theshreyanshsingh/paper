# Chrome extension (MV3)

## Build

From the repo root (Bun is the default package manager):

```bash
bun install
bun run build --filter=@paper/extension
# or from repo root after `bun run build` (turbo builds all)
```

The loadable output is `apps/extension/dist/` (Vite places `app/popup/index.html`, the service worker, offscreen recorder, `inpage.js`, and chunks there; `manifest.json` is copied into `dist` on build).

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

1. **Origins** — Repo defaults target **local dev**: `http://localhost:3000` (web) and `http://127.0.0.1:8787` (Worker) via `@paper/shared` (`PAPER_DEFAULT_APP_BASE` / `PAPER_DEFAULT_API_BASE`). `manifest.json` `externally_connectable` lists **`http://localhost:3000/*`** and **`http://127.0.0.1:3000/*`**. For production, change those constants + manifest + rebuild (or rely on previously saved extension storage URLs).
2. **Sign in** — Click **Continue in your browser**. The extension opens the normal web `/login` flow and receives a short-lived extension token through `/extension/connect`.
3. **Recording mode** — Choose **audio only** or **video + audio**.
4. **Start capture** — Pick a detected meeting tab (uses `tabCapture`) or choose another tab/window/screen through Chrome’s native picker (uses `desktopCapture`). Chunks upload directly to the Worker, which stores media in R2 and progress in D1.
5. **Stop & finish** — The recording page opens immediately while final chunks upload and transcription starts.

## Permissions

`manifest.json` lists **`http://localhost:3000/*`** and **`http://127.0.0.1:3000/*`** under `externally_connectable` for the token bridge. Add your production `https://…` origin before shipping a build that targets prod.

## Architecture (how it fits the backend)

- **Extension** — In-page UI, web-login token bridge, meeting-tab ranking, `tabCapture` for chosen tabs, `desktopCapture` fallback, offscreen `MediaRecorder`, chunk retry/backpressure, and authenticated Worker uploads.
- **Web app (Next.js)** — Sign-in, extension token minting, web-to-D1 user mapping, and recording status pages.
- **Cloudflare Workers** — Authenticated API, **SSE** transcript stream, R2 chunk uploads/finalize, D1 rows, and queue dispatch.
- **Postgres (pgvector)** — Embeddings and checkpoints; **jobs** (Node/Bun) consume Redis, call **OpenRouter**, write vectors.
- **R2** — Raw recording audio/video chunks.

Data flows: **meeting tab/window/screen → offscreen recorder → Worker auth upload → R2 + D1**; **recording finalized → jobs STT provider → D1 recording transcript segments**; **text → embed job → OpenRouter → Postgres**.

See also: [`docs/api/streaming.md`](api/streaming.md), [`docs/database.md`](database.md), [`docs/openrouter.md`](openrouter.md).
