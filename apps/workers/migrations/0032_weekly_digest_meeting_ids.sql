-- Weekly digest: remember which recordings each digest covered (JSON array of recording ids, fixed
-- when jobs first claims the row). The next week's digest then also lists meetings from the previous
-- week that were not ready yet when that digest went out, without listing any meeting twice.
-- NULL on rows written before this migration (those fall back to their stored window).
ALTER TABLE weekly_digest_sends ADD COLUMN meeting_ids TEXT;
