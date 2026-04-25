import { spawn } from 'node:child_process';
import { loadRootEnv } from './root-env.mjs';

function usage() {
  console.error('Usage: node scripts/run-worker-with-root-env.mjs <command> [...args]');
  process.exit(1);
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
