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

/**
 * Replace the email's challenge with a new code. Wrong-guess attempts carry over from an
 * unexpired challenge so resending cannot reset the counter; once locked, no new code is
 * issued until the locked challenge expires.
 */
export async function createOtpChallenge(
  emailRaw: string,
  code: string,
): Promise<{ ok: true } | { ok: false; retryAfterMs: number }> {
  const email = emailRaw.trim().toLowerCase();
  const pool = getPool();
  const hash = hashOtpCode(email, code);
  const now = Date.now();
  const expires = new Date(now + OTP_TTL_MS);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const prev = await c.query<{ attempts: number; expires_at: Date }>(
      `SELECT attempts, expires_at
       FROM web_otp_challenges
       WHERE email = $1
       FOR UPDATE`,
      [email],
    );
    let carriedAttempts = 0;
    let lockedUntil = 0;
    for (const r of prev.rows) {
      const exp = new Date(r.expires_at).getTime();
      if (exp <= now) continue;
      carriedAttempts = Math.max(carriedAttempts, r.attempts);
      if (r.attempts >= MAX_ATTEMPTS) lockedUntil = Math.max(lockedUntil, exp);
    }
    if (lockedUntil > 0) {
      await c.query('COMMIT');
      return { ok: false, retryAfterMs: Math.max(0, lockedUntil - now) };
    }
    await c.query('DELETE FROM web_otp_challenges WHERE email = $1', [email]);
    await c.query(
      `INSERT INTO web_otp_challenges (email, code_hash, expires_at, attempts)
       VALUES ($1, $2, $3, $4)`,
      [email, hash, expires.toISOString(), carriedAttempts],
    );
    await c.query('COMMIT');
    return { ok: true };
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
      // Keep the locked row until it expires so a resend cannot reset the counter.
      await c.query('ROLLBACK');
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
