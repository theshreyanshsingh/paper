# Extension and Backend Map

This is the current system map for the Paper Chrome extension and the backend services it depends on.

The goal of this note is simple: give us one shared mental model before we build on top of it.

## High-level architecture

Paper is split across four main runtime surfaces:

1. `apps/extension`
   Chrome MV3 extension. Owns sign-in handoff, source picking, media capture, chunk upload, and the in-page capture UI.
2. `apps/web`
   Next.js app. Owns user login, Postgres-backed web auth, extension token minting, and the browser page that shows recording progress and transcript output.
3. `apps/workers`
   Cloudflare Worker API. Owns extension auth, recording rows in D1, upload part metadata, R2 writes, transcript segment storage, and enqueueing downstream jobs.
4. `apps/jobs`
   Node/Bun background workers. Own transcription, embeddings, and email queue consumption.

Data is split across three storage systems:

- D1: product state and authorization
- R2: raw recording media chunks
- Postgres + pgvector: web auth tables plus embeddings/checkpoints

## What the extension actually is

The extension is not a normal Chrome popup-first extension.

The real user-facing extension UI is an injected in-page panel:

- `apps/extension/src/background/index.ts`
- `apps/extension/src/inpage/entry.ts`
- `apps/extension/app/popup/main.ts`

Important detail:

- `manifest.json` intentionally does not set `action.default_popup`
- clicking the extension icon injects `inpage.js` into the current tab
- `inpage.js` mounts a Shadow DOM host and reuses the same UI module as the popup bundle

There is still a built popup HTML bundle:

- `apps/extension/app/popup/index.html`

But in current runtime behavior, the toolbar action is wired to show or hide the injected panel, not a native Chrome popup.

## Extension runtime pieces

### 1. Background service worker

Entry:

- `apps/extension/src/background/index.ts`

Responsibilities:

- handle toolbar icon clicks
- inject `inpage.js`
- open web login flow for extension sign-in
- receive the token bridge message from the web app
- persist extension session data in `chrome.storage.local`
- proxy UI requests into capture lifecycle functions

Key message types live in:

- `apps/extension/src/lib/messages.ts`

### 2. Capture state module

Core logic:

- `apps/extension/src/background/capture-state.ts`

Responsibilities:

- discover likely meeting tabs
- start tab capture via `chrome.tabCapture.getMediaStreamId` (needs the activeTab grant from the toolbar-icon click on that tab)
- call Worker `POST /recordings/start`
- create the offscreen document
- take the tab capture stream id only after both, immediately before sending it to the offscreen recorder: the id expires seconds after it is issued, and an unconsumed id blocks the tab ("active stream") until it navigates. If tab capture fails, the server row is aborted.
- refuse a second start while one is in progress (`already_starting`) or a recording runs (`already_recording`)
- send start and stop commands to the offscreen recorder
- keep in-memory active recording state in the background worker

This file is the heart of the extension runtime.

### 3. Offscreen recorder

Entry:

- `apps/extension/src/offscreen/index.ts`

Responsibilities:

- turn the stream id into a real `MediaStream`
- cut the capture into standalone 20-second WebM parts (`src/offscreen/segmenter.ts`): each part comes from its own `MediaRecorder`, so each starts with a WebM header. At a boundary the next recorder is started before the previous one is stopped, in the same task, so no audio is dropped between parts (at most one ~10 ms audio buffer can land in both).
- write each part to IndexedDB first (`src/lib/upload-queue.ts`), then upload it from there (`src/offscreen/uploader.ts`); uploads survive service-worker and browser restarts
- finalize the recording when recording stops

Important current behavior:

- stop releases the tab and mic at once, waits for the last part to be queued, then waits up to 45 s for uploads and `POST /finalize`; anything left keeps uploading in the background

### 4. In-page UI

UI mount:

- `apps/extension/src/inpage/entry.ts`
- `apps/extension/app/popup/main.ts`

Responsibilities:

- render sign-in state
- save local app/api base URLs for dev
- pick recording mode
- list likely meeting tabs
- start capture
- show recording chip state
- stop capture

The same UI module is reused by both:

- popup HTML bundle
- injected in-page panel

### 5. Storage

Storage helpers:

- `apps/extension/src/lib/storage.ts`

Stored values:

- extension session JWT and metadata
- recording mode
- workspace id
- app base URL
- API base URL
- oauth state nonce

## Extension auth flow

This is the most important boundary to understand.

### Step 1: user logs into the web app

The web app uses NextAuth in:

- `apps/web/auth.ts`

Current auth sources:

- email OTP
- Google OAuth
- GitHub OAuth

Web auth data lives in Postgres tables:

- `web_users`
- `web_otp_challenges`

Migration:

- `migrations/postgres/0002_web_auth.sql`

### Step 2: extension opens `/login`

When the extension user clicks sign-in, the background worker:

1. creates a random state nonce
2. stores it in extension local storage
3. opens:
   - `/login?callbackUrl=/extension/connect?...`

Code:

- `apps/extension/src/background/index.ts`

### Step 3: web app mints extension token

After login, `/extension/connect` loads:

- `apps/web/app/extension/connect/page.tsx`
- `apps/web/app/extension/connect/extension-connect-client.tsx`

That client page calls:

- `POST /api/extension/token`

Route:

- `apps/web/app/api/extension/token/route.ts`

Before minting the token, the web app makes sure the Postgres web user is linked to a D1 user and workspace by calling the Worker internal route:

- `POST /v1/internal/extension/ensure-user`

Helpers:

- `apps/web/lib/ensure-web-workspace.ts`
- `apps/workers/src/routes/internal.ts`
- `apps/workers/src/lib/ensure-d1-user.ts`

### Step 4: token is bridged back into the extension

The web `/extension/connect` page sends a message directly to the extension via:

- `chrome.runtime.sendMessage(extId, ...)`

Message schema:

- `packages/shared/src/extension/bridge.ts`

The extension background worker verifies:

- sender origin is trusted
- message shape is correct
- state nonce matches

Then it stores the session locally.

## Identity model

There are two user systems that are intentionally bridged:

1. Web auth user
   Postgres `web_users`
2. Product user
   D1 `users`

The mapping table is:

- `web_user_map`

Migration:

- `apps/workers/migrations/0003_web_user_map.sql`

Important consequence:

- web login authority lives in NextAuth/Postgres
- product authorization lives in D1 workspace membership
- extension JWTs carry the D1 user id and workspace id

## Recording upload flow

This is the current extension-to-backend path.

1. User chooses audio or video in extension UI
2. Extension background chooses a tab or desktop source
3. Extension calls Worker:
   - `POST /v1/workspaces/:ws/recordings/start`
4. Worker creates a D1 `recordings` row with status `uploading`
5. Offscreen recorder starts and emits standalone 20-second WebM parts (queued in IndexedDB)
6. Each part is uploaded to:
   - `PUT /v1/workspaces/:ws/recordings/:rid/parts/:part`
7. Worker stores bytes in R2 and part metadata in D1 `recording_parts`
8. **Per part (when enqueue is configured):** Worker LPUSHes `recording.part.transcription.queued` (via `PAPER_ENQUEUE_BASE_URL` → jobs `/enqueue` → Redis). Jobs download **that part only** from R2, OpenRouter STT, and UPSERT `recording_part_stt` (`GET`/`POST` `/v1/internal/recording/:recordingId/part-stt`).
9. **Browser speech (timed raw text):** before finalize, the extension accumulates Web Speech / tab STT lines, then:
   - `PUT /v1/workspaces/:ws/recordings/:rid/browser-speech` (small JSON → D1 `browser_speech_raw`), or
   - `PUT /v1/workspaces/:ws/recordings/:rid/browser-speech-r2` (large / long sessions → R2 `…/browser-speech-raw.json` + D1 `browser_speech_r2_key`)
10. When recording stops, offscreen recorder calls:
   - `POST /v1/workspaces/:ws/recordings/:rid/finalize`
11. Worker checks expected part count, marks recording `processing`, and enqueues `recording.transcription.requested` (**merge phase**)
12. Jobs load incremental `recording_part_stt` rows (ordered by `part_index`) + browser-speech; build display segments (≈4s windows from part STT; browser-speech + chunk text combined for LLM title/summary); write transcript segments; enqueue embeddings
13. Jobs call internal `recording/complete-stt`
14. Web page polls for status and transcript rows

Worker route file:

- `apps/workers/src/routes/recordings.ts`

Related migrations:

- `apps/workers/migrations/0004_recordings.sql`
- `apps/workers/migrations/0005_recording_transcript_segments.sql`
- `apps/workers/migrations/0020_browser_speech_raw.sql` (`browser_speech_raw` on `recordings`)
- `apps/workers/migrations/0021_browser_speech_r2_key.sql` (optional `browser_speech_r2_key` for large captures in R2)
- `apps/workers/migrations/0022_recording_part_stt.sql` (incremental per-part STT text for merge)

Jobs read raw capture via internal `GET /v1/internal/recording/:recordingId/browser-speech` and per-part STT via `GET /v1/internal/recording/:recordingId/part-stt`.

## Recording page flow

The extension does not render transcript results itself after stop.

Instead:

- `recordings/start` returns `recordingPageUrl`
- when capture stops, the extension opens that page in a new tab

Web page:

- `apps/web/app/w/[workspaceId]/recordings/[recordingId]/page.tsx`

Client status component:

- `apps/web/app/w/[workspaceId]/recordings/[recordingId]/recording-status-client.tsx`

That page polls the web API route:

- `GET /api/recordings/[workspaceId]/[recordingId]`

Which then calls the Worker internal lookup route:

- `POST /v1/internal/recording/lookup`

So the recording page uses the web session plus internal Worker auth, not the extension JWT.

## Worker auth model

There are two auth modes in `apps/workers`.

### Extension auth

Middleware:

- `apps/workers/src/middleware/extension-auth.ts`

Checks:

- `Authorization: Bearer <token>` or `?access_token=`
- token signature with `PAPER_EXTENSION_JWT_SECRET`
- token workspace id matches the route workspace id
- D1 `workspace_members` contains the user

### Internal service auth

Middleware:

- `apps/workers/src/middleware/internal-auth.ts`

Checks:

- `X-Paper-Internal` matches `PAPER_INTERNAL_SECRET`

Used by:

- web app
- jobs

## Jobs and queue model

Main entry:

- `apps/jobs/src/main.ts`

Queue consumer registry:

- `apps/jobs/src/create-worker-registry.ts`

Queues:

- `paper:queue:transcription`
- `paper:queue:embedding`
- `paper:queue:email`

Important event contracts:

- `packages/shared/src/events/domain.ts`

Relevant recording events:

- `recording.part.transcription.queued` (per uploaded WebM part)
- `recording.transcription.requested` (finalize / merge)

### Recording transcription path

Consumers:

- `apps/jobs/src/consumers/recording-part-stt.ts` — one part: R2 GET → OpenRouter STT → internal `POST .../part-stt`
- `apps/jobs/src/consumers/recording-stt.ts` — finalize: `GET .../part-stt` + `GET .../browser-speech` → segments + LLM → `complete-stt`

Behavior (merge job):

1. receive `recording.transcription.requested`
2. load ordered rows from `recording_part_stt` (incremental STT). If none, fall back to browser-speech-only segments when `browser_speech_raw` / R2 ref exists
3. segment timeline from part indices × ~4s slice duration; LLM title/summary uses **combined** browser-speech text + part STT text
4. for **each** segment: `POST` to Worker `recordings/.../segments`, then LPUSH embedding
5. call internal `recording/complete-stt` after all segments

Note: monolithic `transcribeSource({ kind: 'recording', r2Prefix })` (merge-all WebM in jobs) has been removed; multi-part media STT runs incrementally via `recording.part.transcription.queued`.

### Embedding path

Consumer:

- `apps/jobs/src/consumers/embed-chunk.ts`

Responsibilities:

- chunk transcript text
- call OpenRouter embeddings API
- write vectors into Postgres `embed_chunks`

Repository:

- `apps/jobs/src/repositories/vectors.ts`

## Data store ownership

### D1

Owns:

- users
- organizations
- workspaces
- workspace membership
- meetings
- transcript segments
- recordings
- recording parts
- recording transcript segments
- web user mapping
- email idempotency

### R2

Owns:

- raw recording chunk objects

### Postgres

Owns:

- `web_users`
- `web_otp_challenges`
- vector rows
- LangGraph/checkpoint data

## Important current reality

These are the places where the code is less complete than the architecture might suggest.

### 1. No meeting-site content scripts

The extension has no `content_scripts`: it works through the toolbar click plus the injected in-page panel, not site-native meeting DOM integrations. The old placeholder adapters (`src/content/index.ts`, `src/adapters/*`) were never built or registered and were removed in 1.1.2. Wiring them in would need host permissions for every meeting site at install time and fragile DOM heuristics, and a false "call ended" would stop a recording early. Recording already stops on its own when the recorded tab is closed or leaves the meeting site.

### 2. The recording flow is separate from the meeting transcript flow

There are two parallel backend models:

- `meetings` plus `transcript_segments`
- `recordings` plus `recording_transcript_segments`

Current extension upload flow uses `recordings`, not `meetings`.

The SSE transcript stream and agent WebSocket routes are for `meetings`:

- `/transcript/stream`
- `/agent/ws`

The extension does not currently use those routes.

### 3. Agent WebSocket is still a stub

File:

- `apps/workers/src/routes/agent-ws.ts`

Current behavior:

- validates message shape
- returns `Echo: <text>`
- does not invoke a real agent pipeline

### 4. Web app product UI is still mostly shell-level

Files:

- `apps/web/app/dashboard/page.tsx`
- `apps/web/app/w/[workspaceId]/page.tsx`

Current status:

- dashboard exists
- recording status page exists
- broader meetings/workspace product UI is still placeholder text

### 5. Production extension bridge is not fully generalized yet

Files:

- `apps/extension/manifest.json`
- `apps/extension/src/background/index.ts`

Current trusted origins are localhost only.

That means production deployment needs both:

- `externally_connectable.matches` updated in manifest
- trusted origin logic updated in background code

### 6. App base URL storage uses a local ad hoc key

File:

- `apps/extension/src/lib/storage.ts`

`getAppBaseUrl()` stores `paperAppBaseUrl` directly instead of using the shared `PAPER_APP_BASE_KEY` constant that exists in `packages/shared`.

This is not breaking today, but it is a small consistency mismatch in the storage model.

## Clean mental model for future work

If we want to work without confusion, this is the right way to think about the system today:

1. Web app handles human login
2. Web app links that human to a D1 product identity
3. Extension receives a Worker JWT for that D1 identity
4. Extension uploads media straight to Worker APIs
5. Worker persists metadata in D1 and bytes in R2
6. Jobs consume queue events and enrich the recording
7. Web app reads enriched status back through internal Worker routes

And just as important:

1. The extension is not yet a true meeting-platform-native integration
2. The live `meetings` pipeline and the uploaded `recordings` pipeline are still separate
3. Transcript, agent, and dashboard experiences are present, but not yet unified

## Best next step before new feature work

Before building more features, we should choose one of these directions explicitly:

1. Keep `recordings` as the primary extension pipeline and build the rest of the product around it
2. Merge extension capture into the `meetings` model so SSE, agent chat, and recordings all share one entity

That choice affects almost every future change:

- transcript model
- agent context
- frontend routes
- queue payloads
- embeddings keys
- permissions and ownership checks

Without settling that, we can still build, but we will keep paying coordination tax.
