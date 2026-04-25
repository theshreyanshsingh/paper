import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';

export type WebUserRow = {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
};

export type EnsuredWebUser = WebUserRow & {
  created: boolean;
};

export async function ensureOAuthUser(input: {
  email: string;
  name?: string | null;
  image?: string | null;
}): Promise<EnsuredWebUser> {
  const pool = getPool();
  const email = input.email.trim().toLowerCase();
  const existing = await pool.query<{ id: string }>('SELECT id FROM web_users WHERE email = $1', [email]);
  const r = await pool.query<WebUserRow>(
    `INSERT INTO web_users (email, name, image, email_verified_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (email) DO UPDATE SET
       name = COALESCE(EXCLUDED.name, web_users.name),
       image = COALESCE(EXCLUDED.image, web_users.image),
       email_verified_at = COALESCE(web_users.email_verified_at, now()),
       updated_at = now()
     RETURNING id, email, name, image`,
    [email, input.name ?? null, input.image ?? null],
  );
  return { ...r.rows[0]!, created: existing.rowCount === 0 };
}

export async function ensureOtpUser(emailRaw: string, client?: PoolClient): Promise<EnsuredWebUser> {
  const email = emailRaw.trim().toLowerCase();
  const run = async (c: PoolClient) => {
    const existing = await c.query<{ id: string }>('SELECT id FROM web_users WHERE email = $1', [email]);
    const r = await c.query<WebUserRow>(
      `INSERT INTO web_users (email, email_verified_at)
       VALUES ($1, now())
       ON CONFLICT (email) DO UPDATE SET
         email_verified_at = now(),
         updated_at = now()
       RETURNING id, email, name, image`,
      [email],
    );
    return { ...r.rows[0]!, created: existing.rowCount === 0 };
  };
  if (client) return run(client);
  const pool = getPool();
  const c = await pool.connect();
  try {
    return await run(c);
  } finally {
    c.release();
  }
}
