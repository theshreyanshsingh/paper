# Release 1.1.1: bug sweep and a new landing page

A sweep of all four apps, driven by realistic scenarios: two tabs recording at once, a tab that
navigates away mid-call, a recording deleted while it is still uploading, a jobs restart during a
merge, a slow uplink, a Regenerate during a queue outage, and so on. Every fix below was a reproducible
failure path in the code. The marketing site was also redrawn (monochrome, hand-drawn, paper-themed)
and its copy checked claim by claim against what the product does.

## Deploy order (important)

1. **D1 migrations 0025–0027** (all additive):
   `cd apps/workers && npx wrangler d1 migrations apply DB --remote`
   - `0025`: `recordings.processing_since`
   - `0026`: `pending_r2_deletes` table (R2 cleanup outbox)
   - `0027`: index on `recording_participant_invites(email)`

   The new Worker reads and writes these, so recording deletes fail until 0026 exists. Apply
   the migrations before deploying the Worker.
2. **Worker** (`cd apps/workers && bun run deploy`).
3. **Jobs service** (`apps/jobs`). It now sends `startSequence` to `segments-bulk`, which only the
   new Worker accepts. Restart with the new `kill_timeout` (pm2) or `stop_grace_period` (Docker) so a
   running merge gets 90 s to finish.
4. **Web app** (Vercel, deploys on merge to `main`).
5. **Extension 1.1.1** (Chrome Web Store), `apps/extension/release/paper-extension-1.1.1.zip`.
   Removes the unused `desktopCapture` permission (removing a permission prompts no one).

## Extension

- **One recording at a time.** Starting a second recording no longer silently stops the one in
  another tab. The panel says so and offers Stop.
- **The recorded tab leaves the meeting site:** the recording stops and finalizes, instead of
  recording whatever the tab shows next. Navigating within the same site keeps recording.
- **The toolbar icon shows `REC`** while recording. On a non-meeting tab, clicking the icon during a
  recording shows a Stop card. On a restricted page (chrome://, the Web Store) it opens Paper in its
  own window.
- **The recording ends on its own** (tab closed, track ended, recording deleted in Paper). The service
  worker learns about it, clears the badge, and opens the recording page once. Stop clicked at the same
  moment shares the same stop instead of racing it.
- **A recording deleted on the server while still capturing** stops the recorder and discards its
  queue instead of queueing parts that can never upload.
- **Slow uplinks.** The part upload timeout scales with part size (25 KB/s floor). After a timeout,
  the uploader drops to one upload at a time.
- **Finalize.** A part queued while finalize was in flight is no longer dropped: the queue row is
  deleted only once no parts remain. Finalize gives up after the token lifetime (the server
  reconciler finalizes those). Parts whose recording row is gone are cleaned up at startup.
- **The offscreen recorder crashing mid-recording** now resumes uploads right away instead of at the
  next service-worker restart.
- **Microphone permission denied** returns a typed error, so the panel shows the right fix.
- **Removed the desktop-picker fallback.** From a service worker its stream id can't be used by the
  offscreen recorder, so it could never work.

## Worker

- **Removing a workspace member** revokes their shares in that workspace, except shares backed by a
  participant invite.
- **Regenerate** clears the per-part transcription cache and asks jobs to re-transcribe every part
  (`retranscribe: true`). If the queue is down, the recording stays `processing` and is retried,
  instead of being marked failed.
- **Deleting a recording** writes its R2 prefix to `pending_r2_deletes` in the same batch as the row
  delete. A cron job bulk-deletes the objects and retries until the prefix stays empty (15-minute
  grace for in-flight uploads). The delete also queues a search-vector purge in jobs.
- **Agent threads:** a running reply refreshes its heartbeat every 15 s, and a stuck run is reclaimed
  after 90 s (was 10 min). In long threads, only the last two turns carry full meeting transcripts.
  Older turns get a pointer, so the context no longer overflows.
- **Translation** covers every segment (it was cut off at 500).
- **`segments-bulk`** accepts `startSequence`, so a retried batch overwrites instead of appending
  duplicates. Part-STT and segment writes bump `updated_at`, so the reconciler sees progress.
- **The 7-day "never transcribed" clock** now runs from `processing_since`, so a Regenerate of an
  old meeting isn't failed immediately. `stt_attempts` resets on every new processing run.
- **Re-inviting** someone whose invite expired reissues it instead of failing.
- **Upload size limits** are enforced while streaming (413 as soon as the limit is passed).
- **Smaller fixes:**
  - Google Calendar settings need owner/admin.
  - Concurrent invite accepts no longer 500.
  - `/email-delivery/record` returns 400 on bad JSON.
  - `/recording/full` sends a correct `Content-Length`.
  - The meetings list query pages ids before aggregating.

## Jobs

- **Regenerate re-transcribes every part** (fanned out over the queue, with the requested model),
  instead of reusing cached text.
- **Summaries** get timestamped lines and no duplicated browser-speech text. Very long meetings are
  summarized in chunks instead of truncated. Every summary call retries.
- **The merge lock is renewed** while a merge runs, and a merge that lost its lock stops before
  writing. A graceful stop gets 90 s. Orphaned jobs count toward the attempt limit.
- **Segment text is capped** at the Worker's 64,000-character limit, and per-part STT sets
  `max_tokens`.
- **STT parsing** accepts numeric strings. An empty reply is retried, not stored as silence.
- **Stale embeddings:** a merge generation counter drops embedding jobs queued for a transcript that
  has since been replaced. The new `recording.embeddings.purge` consumer deletes vectors of deleted
  recordings.
- **`/enqueue`** uses its own fail-fast Redis client (503 during an outage instead of hanging and
  replaying later) and drops byte-identical retries within 120 s. `/healthz` times out after 2 s.
- **R2 reads** have explicit timeouts.

## Web

- **Agent chat** keeps each thread in its own workspace (follow-ups, attachments, history,
  branching). A reply still running shows "Still answering…" and blocks sending. Leaving the page
  aborts the stream.
- **Sign-in:**
  - OTP challenge creation runs in one transaction.
  - `callbackUrl` open redirects (`/\evil.com`) are blocked.
  - OTP rate limits are per email as well as per IP, and wrong-guess attempts survive a resend.
  - Auth emails have a 15 s timeout, and the post-sign-in email no longer blocks sign-in.
- **The summary editor** escapes raw HTML and drops `javascript:` links.
- **Invites** report failures per email. Teams and Settings no longer redirect non-members to their
  personal workspace.
- **Errors no longer leak.** Worker failures become clear 4xx/502/504 responses instead of raw
  error text. Meeting delete, rename, share, settings and invite-accept failures are shown instead
  of swallowed.
- **Fixed hydration mismatches** in meeting dates and the dashboard greeting.

## Landing page

- **Monochrome and paper-themed.** The header is seamless, with no colored elements.
- **Hand-drawn illustrations that sketch themselves on scroll.** They are static with reduced motion
  or without JavaScript.
- **New hero drawing.** It shows the recorder as it really looks while recording (timer, Stop, status;
  no live transcript), then the notes Paper writes after the call.
- **New "Sound familiar?" section.** Four problems, each crossed out by a hand-drawn stroke, with the
  fix Paper ships.
- **The header has no buttons** ("Add to Chrome" and "Open the web app" are gone). The page keeps one
  call to action.
- **Copy matches the code.** Fixed claims the code doesn't back:
  - "search every call": search matches meeting titles and links, not transcript text;
  - "who said what": there are no speaker labels;
  - "emails are optional": the ready email is always sent;
  - "edit the transcript": only the summary is editable;
  - live transcript in the panel: none exists.
