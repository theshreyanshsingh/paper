-- Dev / local seed: one org, user, personal workspace, demo meeting, two transcript rows.
-- Fixed IDs so extension + docs can reference them. Safe to apply once; re-run: delete rows or reset D1.
PRAGMA foreign_keys = ON;

-- Users
INSERT OR IGNORE INTO users (id, email, email_verified_at, name, image_url, created_at, updated_at) VALUES
  ('00000000-0000-4000-8000-000000000002', 'dev@paper.local', 1740000000, 'Dev User', NULL, 1740000000, 1740000000);

-- Organization + membership
INSERT OR IGNORE INTO organizations (id, name, slug, created_at, updated_at) VALUES
  ('00000000-0000-4000-8000-000000000001', 'Paper Dev', 'paper-dev', 1740000000, 1740000000);
INSERT OR IGNORE INTO organization_members (id, organization_id, user_id, role, created_at) VALUES
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'owner', 1740000000);

-- Workspace
INSERT OR IGNORE INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES
  ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'Personal', 'personal', 1740000000, 1740000000);
INSERT OR IGNORE INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000002', 'owner', 1740000000);

-- Demo meeting (id matches extension default in shared)
INSERT OR IGNORE INTO meetings (id, workspace_id, created_by_user_id, title, source_app, status, started_at, ended_at, r2_object_prefix, idempotency_key, created_at, updated_at) VALUES
  (
    '00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000002',
    'Demo meeting',
    'google_meet',
    'ready',
    1740000000,
    NULL,
    NULL,
    'seed-demo-meeting',
    1740000000,
    1740000000
  );

INSERT OR IGNORE INTO transcript_segments (id, meeting_id, sequence, start_ms, end_ms, text, speaker_label, stt_model, created_at) VALUES
  ('00000000-0000-4000-8000-00000000c001', '00000000-0000-4000-8000-000000000004', 0, 0, 2000, 'Hello — this is a seeded line from D1. Replace with live STT.', 'A', 'seed', 1740000000),
  ('00000000-0000-4000-8000-00000000c002', '00000000-0000-4000-8000-000000000004', 1, 2000, 4500, 'Second segment for SSE / cursor tests.', 'B', 'seed', 1740000000);
