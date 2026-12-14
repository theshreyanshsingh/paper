-- Login runs syncParticipantInviteSharesForUser (lookup by invitee email). Emails are stored
-- trimmed and lower-cased, so an equality match on this index replaces the full-table scan.
CREATE INDEX IF NOT EXISTS idx_recording_participant_invites_email ON recording_participant_invites (email);
