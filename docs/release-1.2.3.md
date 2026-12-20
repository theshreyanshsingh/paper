# Release 1.2.3: Paper opens on the spot, on every tab

Extension only. No Worker, jobs, web or database changes, and no new permissions.

## Deploy

Upload `apps/extension/release/paper-extension-1.2.3.zip` to the Chrome Web Store. It includes 1.2.1
and 1.2.2: if those were not uploaded yet, upload 1.2.3 instead.

## Changes

- **No more separate window.** On pages Chrome does not let extensions draw on (the new tab page,
  `chrome://` pages, the Chrome Web Store, the PDF viewer), clicking the Paper icon used to open Paper
  in a new window, which in full screen looks like a new tab. It now opens as Chrome's toolbar popup,
  right under the icon on that tab, with sign-in, the open calls and Stop while recording. On every
  other website the icon still opens the panel in the page.
- The open-calls list no longer shows "Google Meet" twice for Meet's start page.
