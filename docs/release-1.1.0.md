# Release 1.1.0: reliable recording upload and transcription

This release is about one thing: a recording that was captured must always reach the backend and get
transcribed, even when the extension's service worker dies, the network drops, an API call fails, a
token expires or the transcription provider times out.

## Deploy order (important)

Deploy in this order. Each step is backwards compatible with the one before it.

1. **D1 migration 0024** (adds `recordings.stt_attempts` and an index on status/updated_at):
   `cd apps/workers && npx wrangler d1 migrations apply DB --remote`
2. **Worker** (`cd apps/workers && bun run deploy`). This also registers the new cron trigger
   `*/10 * * * *` that runs the recording reconciler.
3. **Jobs service** (`apps/jobs`). The `/enqueue` sidecar now **requires** the `X-Paper-Internal`
   header, so `PAPER_INTERNAL_SECRET` must be set and equal to the Worker's secret.
   `PAPER_API_BASE` must point at the Worker. Optional: `PAPER_JOBS_MAX_ATTEMPTS` (default 6).
   Only for local dev, `PAPER_ENQUEUE_ALLOW_UNAUTHENTICATED=1` turns the auth check off.
   Deploying jobs before the Worker would make the old Worker's unauthenticated enqueue calls fail.
4. **Web app** (Vercel).
5. **Extension 1.1.0** (Chrome Web Store). Older extensions keep working with the new backend.

If you publish the extension under any ID other than the Chrome Web Store listing
(`dgdceeledcbapfbkedodikhdbnbepkik`), set `NEXT_PUBLIC_PAPER_EXTENSION_IDS` on the web app.

## What was broken and what changed

### Extension: recordings dying mid-way / nothing reaching the backend
- Recorded parts now go to a durable IndexedDB queue (`src/lib/upload-queue.ts`) before upload,
  instead of living only in memory. A crashed offscreen document, killed service worker, closed
  browser or offline laptop no longer loses audio. Pending uploads resume on browser start,
  extension reload and offscreen reload.
- New uploader (`src/offscreen/uploader.ts`): 2 parallel uploads, exponential backoff up to 60s,
  wakes immediately when the network comes back, SHA-256 per part, finalize with retries and
  `allowPartial` fallback when a part is permanently lost.
- On a 401 the uploader asks the service worker for a fresh token, but only adopts it when it
  belongs to the same user and workspace. A different signed-in account can never cause queued
  audio to be discarded.
- Fixed a race where stopping during a 20-second segment rollover could lose the last segment or
  hang Stop.
- The recording now stops cleanly when the captured tab or system audio track ends, and
  MediaRecorder start failures are reported instead of leaving a "recording" state with nothing
  being captured.
- The offscreen document sends a keepalive so Chrome does not kill the service worker during a
  long recording. Capture state is persisted in `chrome.storage.session` and re-synced with the
  offscreen document after a service worker restart, so the popup no longer shows "not
  recording" while a recording runs (or the reverse).
- Stop now tells the user when parts are still uploading in the background, instead of
  claiming success or failure too early.

### Worker (Cloudflare)
- `finalize` is idempotent: repeated calls return `alreadyFinalized`, a missing part returns 409
  unless `allowPartial` is sent, and an aborted recording returns 410. A failed enqueue leaves the
  recording in `processing` with an error recorded (it used to be marked `ready` with no
  transcript).
- A part that arrives after finalize triggers a re-merge, so late uploads are transcribed.
- New cron reconciler (`src/lib/recording-reconcile.ts`, every 10 minutes):
  - recordings stuck in `uploading` with parts are finalized and sent to transcription;
  - recordings stuck in `uploading` with no parts are marked `failed`;
  - recordings stuck in `processing` are re-driven up to 3 times, then marked `failed` with a
    reason.
- New internal endpoint `/v1/internal/recording/mark-failed`, used by jobs when transcription is
  given up on, so recordings no longer spin in "processing" forever.
- Enqueue from Worker to jobs is retried (3 attempts, 10s timeout) and authenticated.
- `segments-bulk` supports `replace` for idempotent re-merges (no duplicated transcript lines);
  bad JSON bodies return 400 instead of 500. Unknown routes and unhandled errors return JSON.

### Jobs (transcription pipeline)
- Real retry system: failed jobs are retried with exponential backoff through a Redis delayed
  set, dead-lettered after `PAPER_JOBS_MAX_ATTEMPTS`, and recovered after a process crash
  (in-flight tracking). On shutdown, unfinished jobs are re-queued instead of lost.
- Per-recording merge lock, so two merges of the same recording can no longer race and write
  duplicate or half transcripts.
- The merge waits for part transcriptions, transcribes missing parts inline, and retries when
  some parts failed instead of saving a transcript with holes.
- Timeouts and retries on every outbound call: OpenRouter STT (180s, 3 attempts), R2 reads (60s,
  3 attempts, paginated listing), internal API calls. Errors are classified as retryable or
  permanent, so a bad file is not retried forever and a transient 503 is not treated as fatal.
- Fixed raw JSON (`{"kind":"timed_segments_v1",...}`) leaking into transcripts for silent parts.
- When the model returns invalid JSON for timed transcription, the plain transcript is used
  instead of failing the recording.

### Web app
- Recording page polls with backoff, shows clear messages for failed, aborted and stuck
  recordings, and handles API errors instead of spinning forever.
- Timeouts on all server-side calls to the Worker; Worker errors are passed through with their
  real status.
- Fixed duplicate extension-connect requests in React StrictMode and races on the meetings page.

### Landing page and design
- New marketing page in Space Grotesk with original SVG graphics: a hero illustration of a
  recording in Chrome, assistant and workspace illustrations, and colorful gradient feature tiles.
  Product screenshots are no longer used on the landing page.
- No drop shadows anywhere: every Tailwind `shadow-*` utility now renders as none, and the
  extension popup, recorder dock and in-page cards are flat (borders only). Focus rings and the
  pulsing "recording" dot stay, since they are indicators, not shadows.

### Search
- Re-transcribing a recording now clears its old vector chunks first, so the assistant no longer
  finds text from a previous version of the transcript.

### Security
- Part uploads are limited to part numbers the recording's elapsed time allows (a real
  recording makes one part every 20 s). Late parts can no longer be used to queue thousands of
  re-transcriptions, and jobs skips a merge that a newer successful merge already covered.
- Oversized part uploads are rejected from `Content-Length` before the body is read.
- `allowPartial` finalize can no longer claim more parts than were uploaded (+50).
- Internal secret check on the Worker is constant-time; `X-Paper-Internal` is no longer an
  allowed CORS header (it is only sent server-to-server).
- Error text shown to users no longer includes internal details (jobs errors, enqueue errors,
  Worker responses passed through the web API).
- The extension sign-in page only hands the session token to Paper's own extension IDs in
  production (Chrome Web Store ID, plus `NEXT_PUBLIC_PAPER_EXTENSION_IDS`).
- Only the extension's offscreen recorder can ask the service worker for the session token.

### Outage handling
- If the jobs service is unreachable, recordings stay in `processing` and are retried every
  30 minutes without using up their retry budget; they are marked failed only after 7 days.

### Responsive layout
- New mobile menu on the marketing site, larger tap targets, a phone-sized hero illustration,
  feature rows that stack until large screens, and anchor links that land below the sticky header.

### Agent / chat
- Atomic claim of a chat thread (no double runs), hard run cap of 540s, repaired tool-call
  history, retries on OpenRouter calls, transcript SSE stream guarded and capped.
- `/v1/chat` now requires extension authentication.

## Testing done
- `bun run typecheck`, `lint`, `test`, `build`: all pass.
- Worker end-to-end against local `wrangler dev`: 33/33 checks (finalize idempotency, partial
  finalize, late parts, reconciler, mark-failed, segment replace, auth on enqueue).
- Jobs registry against real Redis: retry → dead-letter → recording marked failed; merge lock
  contention deferred without using up an attempt.
- Extension uploader in a real browser through a fault-injecting proxy: recovery after the page
  was killed mid-recording, 503s, connection resets and a failed finalize all ended with every
  part uploaded and the recording finalized; an expired token with another account signed in
  kept the audio queued until the right account's token was available.

## Known follow-ups (not in this release)
- Agent runs are hard-capped at 540s; very long agent tasks are cut off.
- Team recordings with file attachments are not fully supported in the web UI.
- Inviting a member adds them to the workspace automatically, without an accept step. Left as is
  (product decision).
