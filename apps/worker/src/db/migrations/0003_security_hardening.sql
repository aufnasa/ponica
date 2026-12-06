-- Security hardening migration.
--
-- 1. Invite claim tokens: an owner-provisioned member can no longer claim an account
--    knowing only its e-mail address. `POST /api/users` generates a 32-byte token,
--    returns it once to the owner, and stores only its SHA-256 hash plus a 7-day expiry.
--    `POST /api/auth/set-password` requires that token and consumes it atomically.
ALTER TABLE users ADD COLUMN invite_token_hash TEXT;
ALTER TABLE users ADD COLUMN invite_expires_at INTEGER;

-- 2. Atomic rate limiting. Workers KV has no increment/CAS, so the old get/modify/put
--    counter lost updates under concurrency. This table is incremented with a single
--    UPSERT ... RETURNING statement, which D1 serialises per row.
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_end INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window_end ON rate_limits (window_end);

-- 3. Security audit log (auth, membership and destructive account events).
CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  event TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_events_user ON audit_events (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_created ON audit_events (created_at);

-- 4. One successor batch per parent batch. The nursery/next-crop flow already checks
--    "child exists" before inserting; this constraint makes the check authoritative
--    under concurrent requests. (A pre-existing duplicate would block this migration;
--    the setup guide tells the operator how to detect that before upgrading.)
CREATE UNIQUE INDEX IF NOT EXISTS idx_batches_parent_unique
  ON batches (parent_batch_id)
  WHERE parent_batch_id IS NOT NULL;
