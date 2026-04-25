import { Pool } from 'pg';

const globalForPg = globalThis as unknown as { pgPool: Pool | undefined };

export function getPool(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is required for web auth');
  }
  if (!globalForPg.pgPool) {
    globalForPg.pgPool = new Pool({ connectionString: url, max: 10 });
  }
  return globalForPg.pgPool;
}
