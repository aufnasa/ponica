-- Smoke migration replaced by the real schema in the backend task.
CREATE TABLE IF NOT EXISTS health_check (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
