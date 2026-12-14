# Release 1.2.0: pause, marked moments, shortcuts, calendar titles, and no waiting after a quit

## Deploy order (important)

1. **D1 migrations 0033 and 0034** (both additive):
   `cd apps/workers && npx wrangler d1 migrations apply DB --remote`
   - `0033`: `recordings.client_seen_at`, `recordings.auto_finalized_at` and the `recording_moments` table
   - `0034`: `google_calendar_connections` and `recording_calendar_events`

   The new Worker reads and writes these, so apply them first: a Worker deployed before 0033 fails
   every part upload.
2. **Worker** (`cd apps/workers && bun run deploy`). Then set OpenRouter attribution in the Worker's
   environment. It is no longer in `wrangler.toml`, so the deploy removes the old vars:
   `npx wrangler secret put OPENROUTER_X_TITLE` and `npx wrangler secret put OPENROUTER_HTTP_REFERER`.
   The cron now runs every minute.
3. **Jobs service** (`apps/jobs`): redeploy and restart. Recordings are not transcribed while it is down.
4. **Web app** (Vercel, deploys on merge to `main`).
5. **Extension 1.2.0** (Chrome Web Store), `apps/extension/release/paper-extension-1.2.0.zip`.
   No new permissions. It adds keyboard shortcuts (`commands`), which need no permission prompt.
6. **Google Calendar (optional):** set `GOOGLE_CALENDAR_CLIENT_ID` on the web app and the Worker, and
   `GOOGLE_CALENDAR_CLIENT_SECRET` on the Worker. See
   [configuration.md → Google Calendar](configuration.md#google-calendar). Without them, Settings says
   the integration isn't set up, and nothing else changes.

An older extension keeps working with the new Worker: it sends no heartbeat, so its recordings keep the
2-hour rule for being finished automatically.

## Extension

- **Pause and resume.** Nothing is recorded while paused; transcript times skip the pause. The icon
  shows `II` while paused.
- **Mark moment.** Flags the current moment. The recording page lists marked moments with the line
  being said then and highlights those lines in the transcript.
- **Keyboard shortcuts.** `Alt+Shift+R` starts recording the meeting tab you're on, or stops;
  `Alt+Shift+P` pauses or resumes; `Alt+Shift+M` marks a moment. Change them at
  `chrome://extensions/shortcuts`.
- **"Record this meeting?"** When a Meet, Zoom (web) or Teams call starts making sound and nothing is
  recording, that tab's Paper icon shows `REC?`, once per call. Chrome only lets an extension capture a
  tab after the user clicks its icon or presses its shortcut, so the badge prompts and the click
  starts. It can be turned off in the Paper panel, below the Record button.
- **Quitting or crashing no longer delays the transcript.**
  - The part being recorded is saved locally every 5 seconds instead of every 20, and rebuilt on the
    next run, so a crash loses at most about 5 seconds.
  - As the recorder page unloads (browser quit, extension update), it tells the Worker to finish the
    recording with the parts that already arrived, so transcription starts at once.
  - A heartbeat every 30 seconds, paused or not (and after Stop while the last parts upload), lets
    the Worker finish a recording whose recorder went quiet (crash, laptop asleep) about 3 minutes
    later, instead of after 2 hours. If the recorder was only offline, it picks up where it left off.
  - Parts that were still queued upload when Chrome runs again, and the transcript is redone with them.

## Worker

- `POST …/recordings/:id/heartbeat` and `recordings.client_seen_at`.
- Finalize accepts `interrupted` (finish with the parts that arrived, or `deferred` when none did) and
  `moments`. A later finalize from the same recorder extends the end time and re-runs the merge.
- The reconciler finishes quiet heartbeat recorders after 3 minutes, never fails a recording that has
  parts, and retries a finalize that couldn't reach the queue after a minute.
- **A recorder that comes back reopens its recording.** If a recording was finished early (the
  recorder went quiet: network drop, laptop asleep; or its unload beacon) and a heartbeat or part
  then arrives from it, the recording goes back to `uploading` (`recordings.auto_finalized_at`).
  The rest of the meeting uploads normally and its Stop merges once, instead of a full re-merge per
  part. A merge still running for the early finish publishes nothing and sends no emails
  (`complete-stt` answers `superseded` over `uploading`). Older extensions keep re-merging late parts.
- Finalize's queue key includes the part count and end time, so finalizing a reopened recording
  again is never dropped as a duplicate.
- Part transcription is queued once per part, not again when a part is resent.
- **Removed members lose access** to the workspace's recordings, their own included (404, as for any
  recording they can't see). Teammate shares and participant invites are unchanged.
- **A late summary from an older merge no longer overwrites a Regenerate.** Phase 2 of `complete-stt`
  applies only while the recording is `ready`; the ready email and participant emails need a
  transcript.
- **Channel "load older"** pages on `(created_at, id)`, so messages from the boundary second are no
  longer skipped.
- **Google Calendar** (per user, optional): see the deploy order above.

## Jobs

- A wall-clock end earlier than the last uploaded part (a reconciler guess) is ignored, so the
  transcript is not cut short.
- A part that already has a transcript is not transcribed again. Regenerate's part jobs carry
  `retranscribe: true` and are always redone.
- A merge whose recording was reopened stops after phase 1 (no summary, no emails) and does not count
  as the last merge, so the next one is never skipped.

## Web

- Recording page: **Marked moments** card and highlighted transcript lines.
- Recording page: keeps polling until the AI summary arrives; Edit, Regenerate and the language switch
  wait for it.
- Settings → Integrations: **Google Calendar** card. Recording page: "From your calendar" with the
  attendee list, for the recorder and workspace members.
- Privacy policy: Google Calendar section.

## Known limits

- Transcript times assume every part is 20 seconds. A part cut short (the recorder restarted after an
  error) shifts later times and marked moments slightly.
- A Regenerate that the reconciler has to re-drive (the queue was down) uses the default speech model,
  not the one picked in the dialog.
