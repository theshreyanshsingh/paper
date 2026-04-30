import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..');

function unescapeDoubleQuoted(value) {
  return value
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

function expandEnvValue(value, scope) {
  const expanded = value.replace(/\\?\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g, (match, braced, bare) => {
    if (match.startsWith('\\$')) {
      return match.slice(1);
    }
    const key = braced ?? bare;
    return scope[key] ?? '';
  });
  return expanded.replace(/\\\$/g, '$');
}

function parseDotEnv(text, scope) {
  const parsed = {};
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const normalized = line.startsWith('export ') ? line.slice(7).trim() : line;
    const match = normalized.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) {
      continue;
    }

    const [, key, rawValue] = match;
    let value = rawValue.trim();

    if (value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    } else if (value.startsWith('"') && value.endsWith('"')) {
      value = unescapeDoubleQuoted(value.slice(1, -1));
      value = expandEnvValue(value, { ...scope, ...parsed });
    } else {
      const hashIndex = value.search(/\s#/);
      if (hashIndex >= 0) {
        value = value.slice(0, hashIndex).trim();
      }
      value = expandEnvValue(value, { ...scope, ...parsed });
    }

    parsed[key] = value;
  }

  return parsed;
}

export function getRepoRoot() {
  return repoRoot;
}

export function loadRootEnv(nodeEnv = process.env.NODE_ENV ?? 'development') {
  const systemEnvKeys = new Set(Object.keys(process.env));
  const resolved = { ...process.env };
  const candidates = [
    '.env',
    nodeEnv ? `.env.${nodeEnv}` : null,
    nodeEnv === 'test' ? null : '.env.local',
    nodeEnv ? `.env.${nodeEnv}.local` : null,
  ].filter(Boolean);
  const loadedFiles = [];

  /** If the shell/runtime exported an empty placeholder, still apply the repo `.env` value for these keys. */
  const overrideEmptyFromFile = new Set(['OPENROUTER_API_KEY', 'TAVILY_API_KEY']);

  for (const relativePath of candidates) {
    const absolutePath = join(repoRoot, relativePath);
    if (!existsSync(absolutePath)) {
      continue;
    }

    const parsed = parseDotEnv(readFileSync(absolutePath, 'utf8'), resolved);
    for (const [key, value] of Object.entries(parsed)) {
      if (systemEnvKeys.has(key)) {
        const inherit = resolved[key];
        const empty = inherit === undefined || inherit === '' || String(inherit).trim() === '';
        if (!(overrideEmptyFromFile.has(key) && empty)) {
          continue;
        }
      }
      resolved[key] = value;
    }
    loadedFiles.push(absolutePath);
  }

  for (const [key, value] of Object.entries(resolved)) {
    if (value !== undefined) {
      process.env[key] = value;
    }
  }

  return { repoRoot, loadedFiles };
}
