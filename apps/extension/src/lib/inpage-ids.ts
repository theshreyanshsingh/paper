/** Host + root ids for the in-page panel (icon click → inject `inpage.js`). */
export const PAPER_INPAGE_HOST_ID = 'paper-ext-ui-host' as const;
export const PAPER_EXT_ROOT_ID = 'paper-ext-root' as const;

/**
 * Tag of the in-page host element. A custom element name (not `div`) so generic page rules such as
 * `div { … }` never match it; every host style is also set inline with `!important`.
 */
export const PAPER_INPAGE_HOST_TAG = 'paper-ext-panel' as const;
