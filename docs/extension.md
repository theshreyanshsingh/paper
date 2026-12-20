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

The UI (in-page panel, the stand-alone fallback window and the "Allow microphone" frame) follows the `apps/web` marketing theme: paper background `#fafaf7`, white cards with a 1px `#e5e5e5` border and 16px radius, ink `#171717` with `#525252` / `#737373` for secondary text, no shadows and no accent colors (strong buttons get a 2px ink border; the one main action, **Start recording**, is filled ink), and hand-drawn ink icons ported as static paths from `apps/web/components/marketing/doodles.tsx` (`src/lib/doodles.ts`). Styles: `apps/extension/app/popup/popup.css`.

**Font:** Space Grotesk (latin subset, variable weight), bundled in `apps/extension/font/` with its SIL Open Font License (`font/OFL.txt`, also copied into `dist/font/`). The bytes are inlined into the bundles and registered with the FontFace API under a private family name (`src/lib/paper-font.ts`), so nothing is fetched from Google and a page's CSP cannot block it. The manifest CSP for extension pages is `style-src 'self'; font-src 'self'` (no third-party origins).

**Isolation from the host page:** the panel lives in a shadow root on a custom element (`<paper-ext-panel>`); the host's inline style starts with `all: initial !important` and every property it needs is set with `!important`, sizes are in px (never `rem`), and the font family name is private. Page CSS cannot reach the panel and the panel's CSS cannot leak out.

**Recording indicator:** inside the panel the recording dot is ink, like the site's hero drawing. The toolbar `REC` badge stays red: it sits in Chrome's toolbar, outside the panel, and is the one signal visible from every tab that a recording is running.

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
3. **What to record** — Two radio groups in the panel. **What to record**: **Video and audio** or **Audio only**
   (remembered for the next call and for the record shortcut). **Your voice**: **Include my voice** (adds your
   microphone) or **Leave my voice out** (only the others in the call are recorded, because the tab does not
   play your own voice). The first time, **Allow microphone** under it asks Chrome once. Title and **Share the summary with
   teammates** are optional; an email typed but not yet added is added when you click **Start recording**.
4. **Start capture** — Pick a detected meeting tab (uses `tabCapture`) or choose another tab/window/screen through Chrome’s native picker (uses `desktopCapture`). Chunks upload directly to the Worker, which stores media in R2 and progress in D1.
5. **Stop & finish** — The recording page opens immediately while final chunks upload and transcription starts.

## While recording (1.2.0)

- **Pause / Resume** — nothing is recorded while paused. Transcript times are recorded time, so they
  skip the pause.
- **Mark moment** — flags the current moment. The recording page lists marked moments with the words
  said then, and highlights those lines in the transcript.
- **Keyboard shortcuts** (change them at `chrome://extensions/shortcuts`):

  | Shortcut | Does |
  | --- | --- |
  | `Alt+Shift+R` (`⌥⇧R` on a Mac) | Start recording the meeting tab you're on, or stop |
  | `Alt+Shift+P` | Pause or resume |
  | `Alt+Shift+M` | Mark a moment |

  Chrome counts a shortcut like a click on the Paper icon, so it can start a tab capture.
- **Record this meeting?** — when a call starts making sound in a Meet, Zoom (web client) or Teams
  tab and Paper isn't recording, the Paper icon on that tab shows **REC?**, once per call. Click it,
  or press the shortcut. Chrome lets an extension capture a tab only after the user invokes it, so
  the badge prompts and the click starts. Turn the reminder off under the Record button.

## Where the panel opens (1.2.1)

- **Any website.** Clicking the Paper icon opens the panel on every `http(s)` page, so you can sign
  in, stop or pause a recording, or change the REC? reminder from any tab.
- **Record only on a call's tab** (Google Meet, Microsoft Teams, Zoom web client). On any other site
  the panel says so ("This tab is not a call"), lists your open meeting tabs with a button that
  switches to each, and says to click the Paper icon there (or press the record shortcut). Chrome
  only lets an extension capture a tab after the icon or a shortcut is used on that tab, so switching
  cannot start the recording by itself. The worker also refuses to start a capture on a tab that is
  not a call.
- **Chrome's own pages** (new tab, `chrome://`, the Web Store, the PDF viewer) cannot hold the panel:
  there the icon opens Paper as Chrome's toolbar popup, under the icon on the same tab (1.2.3), with
  the same explanation and sign-in, and Stop while recording. The worker sets the popup per tab when
  a tab goes to such a page and clears it when it goes back to a website (`action.setPopup`); a page
  found only by trying (a PDF) gets it on the first click (`action.openPopup`). Only where Chrome
  cannot open the popup (before Chrome 127) does a small Paper window open instead.

The panel opens without waiting on the network. Settings come from one local read; the
participant-emails setting is the last known value, refreshed in the background (the Worker enforces
it either way). A second click on the icon toggles the open panel instead of re-sending the panel
script. The What to record and Your voice choices and the one-time microphone grant update the panel in place, so a
typed title and participants stay. While recording, the timer counts locally and the panel re-reads
the state every 3 seconds; start, stop, pause and marked moments also reach every open panel at once
through a storage signal.

## When the meeting tab closes

Closing the recorded tab (or leaving the meeting site in it) ends the capture. The recorder hands over
the last part (everything up to the close), queues it with the rest, marks the recording stopped and
finalizes it as soon as the queued parts are uploaded, so transcription starts right away and covers
the call up to the moment the tab closed. The recording page opens in a new tab. Parts that cannot
upload yet (offline) stay on the computer and finish on their own, also after a restart.

## When the browser quits or crashes

- The part being recorded is saved locally every 5 seconds, not only every 20, so a crash or quit
  loses at most about 5 seconds.
- As the recorder page unloads (browser quit, extension reload or update), it asks the Worker to
  finish the recording with the parts that already arrived, so transcription starts right away.
- The recorder sends a heartbeat every 30 seconds, paused or not, and after Stop until the last
  parts are uploaded (at most 30 minutes). If it goes quiet (crash, laptop asleep), the Worker's
  every-minute cron finishes the recording about 3 minutes later. Older extensions without the
  heartbeat keep the 2-hour rule.
- If the recorder was only offline or asleep and comes back (a heartbeat or a part arrives), the
  Worker reopens the recording: the rest uploads as usual and the recorder's own Stop transcribes
  everything once. A merge still running for the early finish publishes nothing.
- Parts still queued locally upload when Chrome runs again; each one re-runs the merge, and the
  final finalize corrects the end time, so the transcript ends up complete.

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
