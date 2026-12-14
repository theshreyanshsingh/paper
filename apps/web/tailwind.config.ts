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
      // Product rule: no drop shadows anywhere. Every `shadow-*` utility renders as no shadow
      // (focus rings use `ring-*`, which is separate and still works).
      boxShadow: {
        DEFAULT: 'none',
        sm: 'none',
        md: 'none',
        lg: 'none',
        xl: 'none',
        '2xl': 'none',
        inner: 'none',
      },
      dropShadow: {
        DEFAULT: 'none',
        sm: 'none',
        md: 'none',
        lg: 'none',
        xl: 'none',
        '2xl': 'none',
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
