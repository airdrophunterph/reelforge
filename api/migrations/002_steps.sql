-- how long every part of making a video took; times are milliseconds since 1970, and t1 is empty while a step is running
CREATE TABLE IF NOT EXISTS steps (
  id INTEGER PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, kind TEXT NOT NULL, scene INTEGER, try INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '', t0 INTEGER NOT NULL, t1 INTEGER, ok INTEGER, tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS steps_job ON steps(job_id, t0);
