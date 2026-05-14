import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

function writePackagedManifest(inputPath: string, outputPath: string): void {
  const manifest = JSON.parse(readFileSync(inputPath, 'utf8')) as {
    host_permissions?: string[];
    externally_connectable?: { matches?: string[] };
    web_accessible_resources?: Array<{ matches?: string[] }>;
  };
  if (process.env.VITE_ALLOW_LOOPBACK_APP_STORAGE !== '1') {
    manifest.host_permissions = ['https://papi.nearzero.dev/*'];
    manifest.externally_connectable = {
      ...manifest.externally_connectable,
      matches: ['https://paper.nearzero.dev/*'],
    };
    for (const resource of manifest.web_accessible_resources ?? []) {
      resource.matches = resource.matches?.filter(
        (match) => !match.includes('localhost') && !match.includes('127.0.0.1')
      );
    }
  }
  writeFileSync(outputPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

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
          writePackagedManifest(m, o);
        }
      },
    },
  ],
});
