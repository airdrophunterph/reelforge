-- a series: one topic told over several videos. data holds the plan (what stays the same, and what each episode does)
CREATE TABLE IF NOT EXISTS series (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))), user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE INDEX IF NOT EXISTS series_user ON series(user_id, updated_at DESC);
-- which video is which episode. Deleting a series keeps its videos
CREATE TABLE IF NOT EXISTS episodes (series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE, n INTEGER NOT NULL, project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE, PRIMARY KEY (series_id, n));
