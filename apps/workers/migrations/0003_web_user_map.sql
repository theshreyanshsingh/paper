-- Map NextAuth (Postgres) web user id to D1 `users` for extension + Worker auth.
PRAGMA foreign_keys = ON;

CREATE TABLE web_user_map (
  web_user_id TEXT PRIMARY KEY,
  d1_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (d1_user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX idx_web_user_map_d1 ON web_user_map (d1_user_id);
