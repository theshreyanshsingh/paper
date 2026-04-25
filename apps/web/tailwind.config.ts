import type { Config } from 'tailwindcss';

const config: Config = {
  // Include `lib` — layout tokens in `lib/marketing.ts` must be scanned or width/utilities are purged.
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.ts'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)', 'Arial', 'Helvetica', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        serif: ['var(--font-serif)', 'Georgia', 'Cambria', 'serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      colors: {
        paper: {
          bg: 'var(--paper-bg)',
          surface: 'var(--paper-surface)',
          border: 'var(--paper-border)',
          accent: 'var(--paper-accent)', // neutral, not green
        },
      },
    },
  },
  plugins: [],
};

export default config;
