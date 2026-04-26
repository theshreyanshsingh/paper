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
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'PAPER_ENQUEUE_BASE_URL',
  'PAPER_R2_USE_S3_API',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_ACCOUNT_ID',
  'R2_BUCKET',
];

function usage() {
  console.error('Usage: node scripts/run-worker-with-root-env.mjs <command> [...args]');
  process.exit(1);
}

function syncWorkerDevVars() {
  const lines = ['# Generated from the repo-root .env by scripts/run-worker-with-root-env.mjs'];
  for (const key of workerDevVarKeys) {
    const value = process.env[key];
    if (!value) continue;
    lines.push(`${key}=${JSON.stringify(value)}`);
  }
  writeFileSync(devVarsPath, `${lines.join('\n')}\n`);
}

async function applyLocalD1Migrations() {
  await new Promise((resolve, reject) => {
    const child = spawn('wrangler', ['d1', 'migrations', 'apply', 'DB', '--local'], {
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
  if (command === 'wrangler' && args[0] === 'dev') {
    syncWorkerDevVars();
    if (!args.includes('--remote')) {
      await applyLocalD1Migrations();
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
