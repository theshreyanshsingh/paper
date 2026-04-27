-- Raw markdown from jobs: full transcript (STT) and Fireflies-style AI meeting summary
PRAGMA foreign_keys = ON;

ALTER TABLE recordings ADD COLUMN transcript_markdown TEXT;
ALTER TABLE recordings ADD COLUMN ai_summary_markdown TEXT;
