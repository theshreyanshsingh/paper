-- Optional user-edited meeting summary (markdown); transcript remains source for STT.
PRAGMA foreign_keys = ON;

ALTER TABLE recordings ADD COLUMN summary_markdown TEXT;
