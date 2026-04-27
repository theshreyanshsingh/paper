#!/usr/bin/env node
/**
 * Run migrations/postgres/*.sql in order against DATABASE_URL.
 * No ORM — plain SQL files only.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRootEnv } from './root-env.mjs';

loadRootEnv();

const { Client } = pg;
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const dir = join(root, 'migrations/postgres');

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const files = (await readdir(dir))
  .filter((f) => f.endsWith('.sql'))
  .sort();

const knownMigrationTables = new Map([
  ['0001_init.sql', ['embed_chunks', 'meeting_synthesis', 'langgraph_checkpoints']],
  ['0002_web_auth.sql', ['web_users', 'web_otp_challenges']],
]);

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const connectAttempts = positiveInt(process.env.PAPER_PG_CONNECT_ATTEMPTS, 30);
const connectRetryMs = positiveInt(process.env.PAPER_PG_CONNECT_RETRY_MS, 1000);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function databaseTarget(connectionString) {
  try {
    const parsed = new URL(connectionString);
    return `${parsed.hostname}:${parsed.port || '5432'}${parsed.pathname}`;
  } catch {
    return 'DATABASE_URL';
  }
}

async function connectWithRetry(connectionString) {
  let lastError;
  const target = databaseTarget(connectionString);
  for (let attempt = 1; attempt <= connectAttempts; attempt += 1) {
    const client = new Client({ connectionString });
    try {
      await client.connect();
      return client;
    } catch (e) {
      lastError = e;
      try {
        await client.end();
      } catch {
        // ignore cleanup errors from failed connection attempts
      }
      if (attempt === connectAttempts) {
        break;
      }
      const message = e instanceof Error ? e.message : String(e);
      console.warn(`Waiting for Postgres at ${target} (${attempt}/${connectAttempts}): ${message}`);
      await sleep(connectRetryMs);
    }
  }
  throw lastError;
}

const client = await connectWithRetry(url);
try {
  await client.query(`
    CREATE TABLE IF NOT EXISTS paper_schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  for (const f of files) {
    const applied = await client.query('SELECT 1 FROM paper_schema_migrations WHERE filename = $1', [f]);
    if (applied.rowCount > 0) {
      console.log('Skipping', f);
      continue;
    }

    const baselineTables = knownMigrationTables.get(f);
    if (baselineTables?.length) {
      const existingTables = await client.query(
        `
          SELECT COUNT(*)::int AS count
          FROM unnest($1::text[]) AS t(name)
          WHERE to_regclass('public.' || t.name) IS NOT NULL
        `,
        [baselineTables]
      );
      if (existingTables.rows[0]?.count === baselineTables.length) {
        await client.query('INSERT INTO paper_schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING', [
          f,
        ]);
        console.log('Baselining', f);
        continue;
      }
    }

    const sql = await readFile(join(dir, f), 'utf8');
    console.log('Applying', f);
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('INSERT INTO paper_schema_migrations (filename) VALUES ($1)', [f]);
    await client.query('COMMIT');
  }
  console.log('Postgres migrations done.');
} catch (e) {
  try {
    await client.query('ROLLBACK');
  } catch {
    // ignore
  }
  throw e;
} finally {
  await client.end();
}
