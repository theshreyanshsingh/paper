import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

/** `D1Database.exec` runs one statement per line: drop comments and put each statement on its own line. */
function migrationStatements(sql: string): string {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, '').trim())
    .filter(Boolean)
    .join(' ')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `${s};`)
    .join('\n');
}

/**
 * A real (workerd-backed) D1 database with every migration in `apps/workers/migrations` applied,
 * for tests that exercise route SQL. Call `dispose` when done.
 */
export async function createMigratedD1(): Promise<{ db: D1Database; dispose: () => Promise<void> }> {
  const mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response(null, { status: 404 }); } }',
    d1Databases: ['DB'],
  });
  const db = (await mf.getD1Database('DB')) as unknown as D1Database;
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()) {
    const statements = migrationStatements(readFileSync(`${MIGRATIONS_DIR}/${file}`, 'utf8'));
    if (statements) await db.exec(statements);
  }
  return { db, dispose: () => mf.dispose() };
}
