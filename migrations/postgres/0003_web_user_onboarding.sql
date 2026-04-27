-- Onboarding: new accounts complete a short questionnaire; existing users are backfilled as completed.
ALTER TABLE web_users
  ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS onboarding_answers JSONB;

-- Pre-migration accounts: they already have a row; mark onboarding done so we do not block them.
UPDATE web_users SET onboarding_completed_at = now() WHERE onboarding_completed_at IS NULL;
