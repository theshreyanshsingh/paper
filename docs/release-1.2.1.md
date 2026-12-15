# Release 1.2.1: the panel on every website, and a faster panel

Extension only. No Worker, jobs, web or database changes, and no new permissions.

## Deploy

Upload `apps/extension/release/paper-extension-1.2.1.zip` to the Chrome Web Store. It replaces 1.2.0:
if 1.2.0 was not uploaded yet, upload 1.2.1 instead.

## Changes

- **The panel opens on any website.** Sign in, stop or pause from any tab. On a tab that is not a
  call, the panel explains that Paper records Google Meet, Microsoft Teams and Zoom calls, lists the
  open meeting tabs with a button to switch to each, and says to click the Paper icon there. Chrome's
  own pages (new tab, settings, the Web Store) open a small Paper window with the same explanation,
  instead of a red "!" on the icon. The old "Open Paper on a meeting tab" card is gone.
- **Faster and smoother panel.** No network wait before it shows; a second icon click toggles it
  without re-sending the 140 KB panel script; it opens with a short fade (off with reduced motion);
  switching video/audio and allowing the microphone no longer redraw it (a typed title stays); a
  running recording shows at once, without the Record form flashing first; the timer counts smoothly
  and the panel asks the extension for the state every 3 seconds instead of every second.
- **Start only on a call's tab.** The extension refuses to start a capture on any other tab, whatever
  asks for it.
- **Closing the meeting tab** still ends the recording and transcribes everything up to the close
  (now covered by tests for both orders in which Chrome reports the end of the capture).
