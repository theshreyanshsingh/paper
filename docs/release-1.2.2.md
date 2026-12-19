# Release 1.2.2: a clearer, instant record form

Extension only. No Worker, jobs, web or database changes, and no new permissions. The message that
starts a recording is the same as in 1.2.1 (mode, microphone, title, teammates).

## Deploy

Upload `apps/extension/release/paper-extension-1.2.2.zip` to the Chrome Web Store. It includes
everything in 1.2.1: if 1.2.1 was not uploaded yet, upload 1.2.2 instead.

## Changes

- **What to record, as radio buttons.** The two unlabelled camera and microphone icons at the top of
  the panel (easy to read as "camera on" and "mute") are replaced by radio buttons in the form:
  **Video and audio** or **Audio only**, each with one line on what it gives. Choosing is instant:
  nothing is redrawn.
- **Your voice, as radio buttons.** **Include my voice** or **Leave my voice out** instead of "Tab sound
  only / Tab sound and my microphone", saying that without it only the others in the call are
  recorded. Choosing Include shows Chrome's one-time **Allow microphone** prompt right away (before, it
  only showed after reopening the panel, while Record asked for it).
- **Shorter form.** Title is marked optional; sharing with teammates opens from one link; one
  **Start recording** button (filled) whatever the choice; Close is the x at the top.
- **No lost teammate.** An email typed but not added is added when you click Start recording (an
  invalid one is pointed out instead of being dropped).
