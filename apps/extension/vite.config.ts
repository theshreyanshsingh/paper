import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { cpSync, existsSync, writeFileSync } from 'node:fs';

export default defineConfig({
  base: './',
  publicDir: false,
  build: {
    outDir: 'dist',
    /** When unset, first build wipes `dist` (clean). Set `EXTENSION_WATCH_ALL=1` for parallel multi-config watch. */
    emptyOutDir: process.env.EXTENSION_WATCH_ALL === '1' ? false : true,
    rollupOptions: {
      input: {
        background: resolve(__dirname, 'src/background/index.ts'),
        offscreen: resolve(__dirname, 'src/offscreen/index.ts'),
        popup: resolve(__dirname, 'app/popup/index.html'),
        'mic-embed': resolve(__dirname, 'app/mic-grant/embed.html'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name].js',
        assetFileNames: 'assets/[name][extname]',
        format: 'es',
      },
    },
  },
  plugins: [
    {
      name: 'copy-manifest',
      closeBundle: () => {
        const m = resolve(__dirname, 'manifest.json');
        const o = resolve(__dirname, 'dist/manifest.json');
        if (existsSync(m)) {
          cpSync(m, o);
        }
        const fontDir = resolve(__dirname, 'font');
        const fontOutDir = resolve(__dirname, 'dist/font');
        if (existsSync(fontDir)) {
          cpSync(fontDir, fontOutDir, { recursive: true });
        }
        const iconDir = resolve(__dirname, 'icons');
        const iconOutDir = resolve(__dirname, 'dist/icons');
        if (existsSync(iconDir)) {
          cpSync(iconDir, iconOutDir, { recursive: true });
        }
        writeFileSync(
          resolve(__dirname, 'dist/offscreen.html'),
          '<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="./offscreen.js"></script></body></html>\n'
        );
      },
    },
  ],
});
