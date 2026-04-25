#!/usr/bin/env node
/**
 * Fails the build if the toolbar "square" can come back: `action.default_popup` must
 * be absent. Chrome has no other way to show that native popup.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const manifestPath = join(__dirname, '../dist/manifest.json');

const raw = readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(raw);
if (manifest.action && Object.hasOwn(manifest.action, 'default_popup')) {
  // eslint-disable-next-line no-console
  console.error(
    'FATAL: dist/manifest.json must NOT set action.default_popup (removes the Chrome toolbar square). Remove it from source manifest and rebuild.',
  );
  process.exit(1);
}

// eslint-disable-next-line no-console
console.log('OK: no action.default_popup in dist/manifest.json');
