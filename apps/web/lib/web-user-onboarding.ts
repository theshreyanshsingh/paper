import { getPool } from '@/lib/db';

export type OnboardingAnswers = {
  heardAbout: string;
  primaryUse: string;
  companySize: string;
};

export async function isOnboardingComplete(webUserId: string): Promise<boolean> {
  const pool = getPool();
  const r = await pool.query<{ onboarding_completed_at: Date | null }>(
    'SELECT onboarding_completed_at FROM web_users WHERE id = $1',
    [webUserId]
  );
  if (r.rowCount === 0) return true;
  return r.rows[0]!.onboarding_completed_at != null;
}

/** Session.name should reflect Postgres so onboarding and settings stay in sync. */
export async function getWebUserNameForSession(webUserId: string): Promise<string | null> {
  const pool = getPool();
  const r = await pool.query<{ name: string | null }>('SELECT name FROM web_users WHERE id = $1', [webUserId]);
  if (r.rowCount === 0) return null;
  return r.rows[0]!.name;
}

export async function completeOnboarding(input: {
  webUserId: string;
  displayName: string;
  answers: OnboardingAnswers;
}): Promise<void> {
  const pool = getPool();
  const name = input.displayName.trim();
  if (name.length > 200) {
    throw new Error('Name too long');
  }
  await pool.query(
    `UPDATE web_users
     SET name = $1,
         onboarding_answers = $2::jsonb,
         onboarding_completed_at = now(),
         updated_at = now()
     WHERE id = $3`,
    [name, JSON.stringify(input.answers), input.webUserId]
  );
}
