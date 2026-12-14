/**
 * Inline styles on the in-page host element are always set with `!important`: inline important
 * declarations beat every page rule, `!important` ones included, so the host page cannot move,
 * hide, resize or restyle the panel. (A plain `el.style.top = …` would drop the important flag.)
 *
 * An empty value removes the property.
 */
export function setHostStyles(host: HTMLElement, styles: Record<string, string>): void {
  for (const [property, value] of Object.entries(styles)) {
    if (value === '') {
      host.style.removeProperty(property);
    } else {
      host.style.setProperty(property, value, 'important');
    }
  }
}

/** Panel widths (px only: the host page's root font size must not scale the panel). */
export const PANEL_WIDTH = {
  idle: 'min(340px, calc(100vw - 32px))',
  recording: 'min(300px, calc(100vw - 32px))',
} as const;

export const DOCK_SIZE_PX = 56;

/**
 * Base style of a host element (the panel, the unsupported-tab card): after `all: initial`, pin it
 * to the top right of the viewport. Plain data, so the worker can pass it to injected functions.
 */
export const HOST_BASE_STYLES: Readonly<Record<string, string>> = {
  display: 'block',
  position: 'fixed',
  top: '16px',
  right: '16px',
  'z-index': '2147483640',
  width: PANEL_WIDTH.idle,
  'max-height': 'calc(100vh - 32px)',
  'overflow-x': 'hidden',
  'overflow-y': 'auto',
  'border-radius': '16px',
  background: 'transparent',
  margin: '0',
  padding: '0',
  border: '0',
  'box-shadow': 'none',
  'box-sizing': 'border-box',
  color: '#171717',
  direction: 'ltr',
  'unicode-bidi': 'isolate',
  'text-align': 'left',
  opacity: '1',
  filter: 'none',
  transform: 'none',
  'mix-blend-mode': 'normal',
  isolation: 'isolate',
  contain: 'layout style paint',
  'color-scheme': 'only light',
  'pointer-events': 'auto',
  visibility: 'visible',
  'scrollbar-width': 'thin',
};

/** Reset everything the page could set on `host`, then apply `HOST_BASE_STYLES` (all `!important`). */
export function applyHostBaseStyle(host: HTMLElement): void {
  host.style.cssText = 'all: initial !important';
  setHostStyles(host, HOST_BASE_STYLES);
}
