#!/usr/bin/env node
/**
 * Fails the build if the toolbar "square" can come back: `action.default_popup` must
 * be absent. Chrome has no other way to show that native popup.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const distPath = join(__dirname, '../dist');
const manifestPath = join(__dirname, '../dist/manifest.json');
const disallowedProdTokens = [
  'http://localhost',
  'http://127.0.0.1',
  'VITE_',
  'OPENROUTER',
  'DATABASE_URL',
  'CLOUDFLARE_API_TOKEN',
];

function fail(message) {
  // eslint-disable-next-line no-console
  console.error(`FATAL: ${message}`);
  process.exit(1);
}

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) {
      out.push(...walkFiles(p));
    } else {
      out.push(p);
    }
  }
  return out;
}

const raw = readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(raw);
if (!/^\d+(?:\.\d+){0,3}$/.test(manifest.version) || manifest.version === '0.0.0') {
  fail(
    'manifest version must be a valid Chrome extension version and not 0.0.0. Bump version in apps/extension/manifest.json.'
  );
}
if (
  (manifest.externally_connectable?.matches ?? []).some(
    (match) => match.includes('localhost') || match.includes('127.0.0.1')
  )
) {
  fail(
    'dist/manifest.json must not expose localhost in externally_connectable for production uploads.'
  );
}
if (manifest.action && Object.hasOwn(manifest.action, 'default_popup')) {
  fail(
    'dist/manifest.json must NOT set action.default_popup (removes the Chrome toolbar square). Remove it from source manifest and rebuild.'
  );
}

const needPerms = ['offscreen', 'tabCapture', 'desktopCapture', 'scripting'];
for (const p of needPerms) {
  if (!Array.isArray(manifest.permissions) || !manifest.permissions.includes(p)) {
    fail(`dist/manifest.json must list permission: ${p}`);
  }
}
if (!manifest.externally_connectable?.matches?.length) {
  fail('dist/manifest.json should set externally_connectable.matches for the web app.');
}

for (const file of walkFiles(distPath)) {
  if (!/\.(?:html|js|json|css)$/.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  for (const token of disallowedProdTokens) {
    if (text.includes(token)) {
      fail(`production dist contains disallowed token "${token}" in ${file}`);
    }
  }
}

// eslint-disable-next-line no-console
console.log('OK: production extension checks');
