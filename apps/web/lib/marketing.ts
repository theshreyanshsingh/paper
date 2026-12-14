/**
 * Narrow column used by secondary marketing pages (blog, pricing, privacy).
 */
export const mktContainer = 'mx-auto w-full min-w-0 max-w-full px-4 sm:px-6 md:w-3/5';

/** Wide column for the landing page and the marketing header/footer. */
export const mktWide = 'mx-auto w-full min-w-0 max-w-6xl px-4 sm:px-6 lg:px-8';

/**
 * Section / hero titles. Marketing pages render in Space Grotesk (see `(marketing)/layout.tsx`),
 * so titles use the sans stack with tight tracking.
 */
export const mktSerifTitle = 'font-sans font-semibold tracking-tight text-neutral-900';

/** Large two-tone section heading (second line muted), used across the landing page. */
export const mktSectionTitle =
  'font-sans text-3xl font-semibold leading-[1.1] tracking-tight text-neutral-900 sm:text-4xl md:text-[2.75rem]';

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
