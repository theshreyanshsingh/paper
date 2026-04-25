/**
 * Picks a tab, window, or screen; returns a streamId for
 * `getUserMedia({ audio: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId }}})`.
 */
export function chooseDesktopStreamId(
  sources: Array<'tab' | 'screen' | 'window' | 'audio'> = ['tab', 'screen', 'window', 'audio']
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!chrome.desktopCapture?.chooseDesktopMedia) {
      reject(new Error('desktopCapture is not available'));
      return;
    }
    try {
      chrome.desktopCapture.chooseDesktopMedia(sources, (streamId) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!streamId) {
          reject(new Error('Share cancelled.'));
          return;
        }
        resolve(streamId);
      });
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}
