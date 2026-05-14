/**
 * Main column + header: centered, ~**60% of viewport** on `md+` (`w-3/5`); full width on small screens.
 */
export const mktContainer = 'mx-auto w-full min-w-0 max-w-full px-4 sm:px-6 md:w-3/5';

/**
 * Instrument Serif: reserve for the hero h1 and top-level section titles only. Body/labels use `font-sans`.
 */
export const mktSerifTitle = 'font-serif font-semibold tracking-tight text-neutral-900';

/** Default marketing CTA: border button, no accent color. */
export const mktButton =
  'inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-300 bg-white px-2 py-1 font-sans text-sm font-medium text-neutral-900 transition hover:border-neutral-400 hover:bg-neutral-50';

/** Small kicker / “Identity”-style label above a section title. */
export const mktKickerPill =
  'mb-3 inline-flex w-fit items-center rounded-full bg-neutral-100 px-2.5 py-0.5 font-sans text-xs font-medium text-neutral-600';

/**
 * Public Chrome Web Store URL for the Paper extension. Override in production with
 * `NEXT_PUBLIC_CHROME_EXTENSION_URL`.
 */
export const chromeExtensionUrl =
  process.env.NEXT_PUBLIC_CHROME_EXTENSION_URL ??
  'https://chromewebstore.google.com/detail/paper/dgdceeledcbapfbkedodikhdbnbepkik';
