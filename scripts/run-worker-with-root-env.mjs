import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRootEnv } from './root-env.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const workerDir = join(scriptsDir, '..', 'apps', 'workers');
const devVarsPath = join(workerDir, '.dev.vars');
const workerDevVarKeys = [
  'PAPER_INTERNAL_SECRET',
  'PAPER_EXTENSION_JWT_SECRET',
  'PAPER_APP_URL',
  'OPENROUTER_API_KEY',
  'OPENROUTER_HTTP_REFERER',
  'OPENROUTER_X_TITLE',
  'OPENROUTER_APP_URL',
  'TAVILY_API_KEY',
  'PAPER_BYOK_ENCRYPTION_KEY',
  'GOOGLE_CALENDAR_CLIENT_ID',
  'GOOGLE_CALENDAR_CLIENT_SECRET',
  'OPENROUTER_CHAT_MODEL',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'PAPER_ENQUEUE_BASE_URL',
  'PAPER_R2_USE_S3_API',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_ACCOUNT_ID',
  'R2_BUCKET',
  'PAPER_BILLING_REQUIRED',
];

function usage() {
  console.error('Usage: node scripts/run-worker-with-root-env.mjs <command> [...args]');
  process.exit(1);
}

function syncWorkerDevVars() {
  const lines = ['# Generated from the repo-root .env by scripts/run-worker-with-root-env.mjs'];
  for (const key of workerDevVarKeys) {
    let value = process.env[key];
    // Local dev: wrangler.toml sets a production enqueue host for deploy parity. Without this line in
    // .dev.vars, wrangler dev would hit that URL and enqueue often 502s (Worker → internet → jobs).
    // Override with PAPER_ENQUEUE_BASE_URL in .env when you need a non-local sidecar.
    if (key === 'PAPER_ENQUEUE_BASE_URL' && (!value || !String(value).trim())) {
      value = 'http://127.0.0.1:8790';
    }
    if (!value) continue;
    lines.push(`${key}=${JSON.stringify(value)}`);
  }
  writeFileSync(devVarsPath, `${lines.join('\n')}\n`);
}

/**
 * Applies migrations. Target: `PAPER_D1_MIGRATIONS_TARGET` = `local` | `remote` (default `local` to match `remote = false` in wrangler.toml).
 * You can set `remote` in .env to push schema to production D1 without using remote D1 at dev runtime.
 */
async function applyD1Migrations() {
  const target = (process.env.PAPER_D1_MIGRATIONS_TARGET ?? 'local').toLowerCase();
  const flag = target === 'remote' ? '--remote' : '--local';
  await new Promise((resolve, reject) => {
    const child = spawn('wrangler', ['d1', 'migrations', 'apply', 'DB', flag], {
      stdio: 'inherit',
      env: {
        ...process.env,
        CLOUDFLARE_INCLUDE_PROCESS_ENV: 'true',
      },
      shell: process.platform === 'win32',
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) {
        reject(new Error(`wrangler d1 migrations apply exited with signal ${signal}`));
        return;
      }
      if ((code ?? 1) !== 0) {
        reject(new Error(`wrangler d1 migrations apply exited with code ${code ?? 1}`));
        return;
      }
      resolve(undefined);
    });
  });
}

function forwardTermination(child) {
  const signals = ['SIGINT', 'SIGTERM'];
  for (const signal of signals) {
    process.on(signal, () => {
      if (!child.killed) {
        child.kill(signal);
      }
    });
  }
}

const [, , command, ...args] = process.argv;

if (!command) {
  usage();
}

loadRootEnv();

async function main() {
  // Keep apps/workers/.dev.vars in sync whenever Wrangler runs through this harness (dev, deploy, d1, …).
  if (command === 'wrangler') {
    syncWorkerDevVars();
  }
  if (command === 'wrangler' && args[0] === 'dev') {
    const skipMigrations =
      args.includes('--remote') ||
      process.env.PAPER_SKIP_D1_MIGRATIONS === '1' ||
      process.env.PAPER_SKIP_D1_MIGRATIONS === 'true';
    if (!skipMigrations) {
      const target = (process.env.PAPER_D1_MIGRATIONS_TARGET ?? 'local').toLowerCase();
      try {
        await applyD1Migrations();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`\n[run-worker] wrangler d1 migrations apply (${target}) failed — refusing to start dev with a possibly stale D1 schema.`);
        console.error(
          '  Remote: Code 7403 often means missing/invalid CLOUDFLARE_API_TOKEN or token lacks D1 access.'
        );
        console.error('  Fix: from apps/workers run:');
        console.error('    npx wrangler d1 migrations apply DB --local');
        console.error('    npx wrangler d1 migrations apply DB --remote   # production D1 only\n');
        console.error(msg, '\n');
        console.error('  To bypass (not recommended): PAPER_SKIP_D1_MIGRATIONS=1\n');
        process.exit(1);
      }
    }
  }

  const child = spawn(command, args, {
    stdio: 'inherit',
    env: {
      ...process.env,
      CLOUDFLARE_INCLUDE_PROCESS_ENV: 'true',
    },
    shell: process.platform === 'win32',
  });

  forwardTermination(child);

  child.on('error', (error) => {
    console.error(error);
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
