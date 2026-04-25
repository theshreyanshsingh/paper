#!/usr/bin/env node
/**
 * Run migrations/postgres/*.sql in order against DATABASE_URL.
 * No ORM — plain SQL files only.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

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

const client = new Client({ connectionString: url });
await client.connect();
try {
  for (const f of files) {
    const sql = await readFile(join(dir, f), 'utf8');
    console.log('Applying', f);
    await client.query('BEGIN');
    await client.query(sql);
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
