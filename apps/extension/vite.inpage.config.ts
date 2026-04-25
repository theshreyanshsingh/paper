import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { cpSync, existsSync } from 'node:fs';

/**
 * Second pass: one IIFE file for `scripting.executeScript` (no ESM `import` in the output).
 * Run after the main Vite build: `npm run build` in this package.
 */
export default defineConfig({
  base: './',
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    rollupOptions: {
      input: {
        inpage: resolve(__dirname, 'src/inpage/entry.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        format: 'iife',
        inlineDynamicImports: true,
        assetFileNames: 'inpage-assets/[name][extname]',
        chunkFileNames: 'inpage-chunks/[name].js',
      },
    },
  },
  plugins: [
    {
      name: 'copy-manifest-inpage',
      closeBundle: () => {
        const m = resolve(__dirname, 'manifest.json');
        const o = resolve(__dirname, 'dist/manifest.json');
        if (existsSync(m)) {
          cpSync(m, o);
        }
      },
    },
  ],
});
