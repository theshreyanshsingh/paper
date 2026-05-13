/**
 * Watch main + inpage Vite builds in parallel (MV3 dev). Recording transcript is produced
 * server-side by `apps/jobs` per-part STT; the extension only uploads media (no in-browser
 * Web Speech text capture).
 *
 * Env EXTENSION_WATCH_ALL=1 prevents the main config from wiping dist on each rebuild.
 */
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const extRoot = join(__dirname, '..');
const env = {
  ...process.env,
  EXTENSION_WATCH_ALL: '1',
  /** Keep localhost web/API overrides when iterating against local `apps/web` + worker. */
  VITE_ALLOW_LOOPBACK_APP_STORAGE: '1',
};

console.log('paper extension: initial build (main + inpage)…');
execSync('vite build && vite build -c vite.inpage.config.ts', {
  cwd: extRoot,
  env,
  stdio: 'inherit',
  shell: true,
});

const common = { cwd: extRoot, env, stdio: 'inherit', shell: true };

const children = [
  spawn('vite', ['build', '--watch'], common),
  spawn('vite', ['build', '--watch', '-c', 'vite.inpage.config.ts'], common),
];

function shutdown(code = 0) {
  for (const c of children) {
    try {
      c.kill('SIGINT');
    } catch {
      /* ignore */
    }
  }
  process.exit(code);
}

for (const c of children) {
  c.on('error', (err) => {
    console.error(err);
    shutdown(1);
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
