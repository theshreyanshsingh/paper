/**
 * Picks a tab, window, or screen; returns a streamId for
 * `getUserMedia({ audio: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId }}})`.
 */
export function chooseDesktopStreamId(
  sources: Array<'tab' | 'screen' | 'window' | 'audio'> = ['tab', 'screen', 'window', 'audio'],
  targetTab?: chrome.tabs.Tab
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!chrome.desktopCapture?.chooseDesktopMedia) {
      reject(new Error('desktopCapture is not available'));
      return;
    }
    try {
      const callback = (streamId: string) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!streamId) {
          reject(new Error('Share cancelled.'));
          return;
        }
        resolve(streamId);
      };
      if (targetTab) {
        chrome.desktopCapture.chooseDesktopMedia(sources, targetTab, callback);
        return;
      }
      chrome.desktopCapture.chooseDesktopMedia(sources, callback);
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}
