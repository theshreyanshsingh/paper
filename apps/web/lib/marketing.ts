import type { CSSProperties } from 'react';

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
  'font-sans text-2xl font-semibold leading-[1.15] tracking-tight text-neutral-900 sm:text-3xl md:text-[2.125rem]';

/** Default marketing CTA: border button, no accent color. */
export const mktButton =
  'inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-300 bg-white px-2 py-1 font-sans text-sm font-medium text-neutral-900 transition hover:border-neutral-400 hover:bg-neutral-50';

/** The main action on a page: same size as {@link mktButton}, with an ink border instead of a fill. */
export const mktButtonStrong =
  'inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-900 bg-white px-2 py-1 font-sans text-sm font-semibold text-neutral-900 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50';

/** The one buy action on a page (Paper Cloud): same size as {@link mktButton}, filled with ink. */
export const mktButtonBuy =
  'inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-900 bg-neutral-900 px-2 py-1 font-sans text-sm font-semibold text-white shadow-[2px_2px_0_0_rgba(23,23,23,0.18)] transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50';

/** Text field matching the buttons: thin graphite edge, ink focus ring. */
export const mktInput =
  'w-full rounded-md border border-neutral-300 bg-white px-2 py-1 font-sans text-sm text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-neutral-900 focus:ring-1 focus:ring-neutral-900';

/** Space Grotesk for everything below (remaps the sans/serif stacks; see app/layout.tsx). */
export const mktGroteskVars = {
  '--font-sans': 'var(--font-grotesk)',
  '--font-serif': 'var(--font-grotesk)',
} as CSSProperties;

/** Small label above a section title: plain ink text, no fill (paper theme). */
export const mktKickerPill =
  'mb-3 inline-flex w-fit items-center gap-2 font-sans text-xs font-semibold uppercase tracking-[0.14em] text-neutral-500';

/** Marketing page background: warm off-white paper. The header uses the same color so it blends in. */
export const mktPaperBg = 'bg-[#fafaf7]';

/** A sheet of paper on the page: white card with a thin graphite edge. */
export const mktCard = 'group rounded-2xl border border-neutral-200 bg-white';

/** Doodle icon inside a `mktCard`: a springy little wiggle while the card is hovered. */
export const mktIconWiggle =
  'transition-transform duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:-rotate-6 group-hover:scale-110 motion-reduce:transition-none';

/**
 * Public Chrome Web Store URL for the Paper extension. Override in production with
 * `NEXT_PUBLIC_CHROME_EXTENSION_URL`.
 */
export const chromeExtensionUrl =
  process.env.NEXT_PUBLIC_CHROME_EXTENSION_URL ??
  'https://chromewebstore.google.com/detail/paper/dgdceeledcbapfbkedodikhdbnbepkik';
