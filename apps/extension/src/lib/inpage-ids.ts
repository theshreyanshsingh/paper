/** Host + root ids for the in-page panel (icon click → inject `inpage.js`). */
export const PAPER_INPAGE_HOST_ID = 'paper-ext-ui-host' as const;
export const PAPER_EXT_ROOT_ID = 'paper-ext-root' as const;

/**
 * Tag of the in-page host element. A custom element name (not `div`) so generic page rules such as
 * `div { … }` never match it; every host style is also set inline with `!important`.
 */
export const PAPER_INPAGE_HOST_TAG = 'paper-ext-panel' as const;

/**
 * Set on the content-script `window` once `inpage.js` ran. Includes the extension version, so a
 * panel left by an older build (whose script can no longer reach the extension) is rebuilt instead
 * of reused. Bump the prefix when the panel's DOM changes in a way an old host cannot take.
 */
export const PAPER_INPAGE_INIT_PREFIX = 'shadow-v8' as const;

export function inpageInitMarker(extensionVersion: string): string {
  return `${PAPER_INPAGE_INIT_PREFIX}:${extensionVersion}`;
}
