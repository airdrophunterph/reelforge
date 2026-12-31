-- the person's own voices. refs: {feeling: {file, text}}; consent: who agreed to it, what they agreed to, and when
CREATE TABLE IF NOT EXISTS voices (
  id TEXT PRIMARY KEY DEFAULT ('v' || lower(hex(randomblob(12)))), user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, gender TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  refs TEXT NOT NULL DEFAULT '{}', consent TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE INDEX IF NOT EXISTS voices_user ON voices(user_id, created_at DESC);
-- how a word is said. name: as written; data: {said}
CREATE TABLE IF NOT EXISTS lexicon (id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))), user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
-- a saved way of speaking: voice, speed and direction
CREATE TABLE IF NOT EXISTS voice_presets (id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))), user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
-- finished recordings of a video's lines. key covers the words, the voice and the direction, so a changed line no longer matches
CREATE TABLE IF NOT EXISTS lines (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, key TEXT NOT NULL, file TEXT NOT NULL, info TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), PRIMARY KEY (project_id, key));
CREATE UNIQUE INDEX IF NOT EXISTS one_active_voice ON jobs(project_id) WHERE type='voice' AND status IN ('queued','running');
