import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { getPool } from '@/lib/db';
import { ensureOtpUser } from '@/lib/auth-users';

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function otpSecret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error('AUTH_SECRET is required');
  return s;
}

export function hashOtpCode(email: string, code: string): string {
  const normalized = email.trim().toLowerCase();
  return createHmac('sha256', otpSecret()).update(`${normalized}:${code}`).digest('hex');
}

export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export async function createOtpChallenge(emailRaw: string, code: string): Promise<void> {
  const email = emailRaw.trim().toLowerCase();
  const pool = getPool();
  const hash = hashOtpCode(email, code);
  const expires = new Date(Date.now() + OTP_TTL_MS);
  await pool.query('BEGIN');
  try {
    await pool.query('DELETE FROM web_otp_challenges WHERE email = $1', [email]);
    await pool.query(
      `INSERT INTO web_otp_challenges (email, code_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [email, hash, expires.toISOString()],
    );
    await pool.query('COMMIT');
  } catch (e) {
    await pool.query('ROLLBACK');
    throw e;
  }
}

export async function verifyOtpAndResolveUser(
  emailRaw: string,
  code: string,
): Promise<{ id: string; email: string; name: string | null; created: boolean } | null> {
  const email = emailRaw.trim().toLowerCase();
  const pool = getPool();
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const row = await c.query<{
      id: string;
      code_hash: string;
      expires_at: Date;
      attempts: number;
    }>(
      `SELECT id, code_hash, expires_at, attempts
       FROM web_otp_challenges
       WHERE email = $1
       FOR UPDATE`,
      [email],
    );
    const challenge = row.rows[0];
    if (!challenge) {
      await c.query('ROLLBACK');
      return null;
    }
    if (new Date(challenge.expires_at).getTime() < Date.now()) {
      await c.query('DELETE FROM web_otp_challenges WHERE id = $1', [challenge.id]);
      await c.query('COMMIT');
      return null;
    }
    if (challenge.attempts >= MAX_ATTEMPTS) {
      await c.query('DELETE FROM web_otp_challenges WHERE id = $1', [challenge.id]);
      await c.query('COMMIT');
      return null;
    }
    const expected = Buffer.from(challenge.code_hash, 'hex');
    const actual = Buffer.from(hashOtpCode(email, code), 'hex');
    const ok = expected.length === actual.length && timingSafeEqual(expected, actual);
    if (!ok) {
      await c.query(
        `UPDATE web_otp_challenges SET attempts = attempts + 1 WHERE id = $1`,
        [challenge.id],
      );
      await c.query('COMMIT');
      return null;
    }
    await c.query('DELETE FROM web_otp_challenges WHERE email = $1', [email]);
    const user = await ensureOtpUser(email, c);
    await c.query('COMMIT');
    return { id: user.id, email: user.email, name: user.name, created: user.created };
  } catch (e) {
    try {
      await c.query('ROLLBACK');
    } catch {
      // ignore
    }
    throw e;
  } finally {
    c.release();
  }
}
