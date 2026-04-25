/**
 * Single source for marketing + extension UI. Aligns with `apps/web/app/globals.css`
 * and Tailwind `neutral-*` / `lib/marketing.ts` (light theme only).
 */
export const paperBranding = {
  colors: {
    bg: '#ffffff',
    surface: '#fafafa',
    border: '#e5e5e5',
    borderStrong: '#d4d4d4',
    text: '#171717',
    textSecondary: '#262626',
    muted: '#525252',
    subtle: '#737373',
    success: '#15803d',
    danger: '#b91c1c',
  },
  radii: {
    card: '16px',
    control: '6px',
    pill: '9999px',
  },
  fontFamily: {
    sans: 'var(--paper-font-sans, "Instrument Sans", system-ui, sans-serif)',
    serif: 'var(--paper-font-serif, "Instrument Serif", Georgia, "Times New Roman", serif)',
  },
} as const;

/** Mirrors `mktKickerPill` + label tone from the landing page. */
export const paperUiCopy = {
  name: 'Paper',
  tagline: 'Run web meetings with a copilot you control.',
} as const;
