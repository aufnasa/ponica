-- Ponica v1 schema.
-- Applied with `wrangler d1 migrations apply DB` (binding name, not database name).
-- Timestamps are Unix epoch milliseconds. "Days" are MYT (UTC+8) calendar days.
-- Foreign keys are declared for integrity; account/system deletes also remove child rows
-- explicitly so the Worker never depends on PRAGMA foreign_keys.

-- ---------------------------------------------------------------------------
-- Accounts, sessions, config
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT,
  password_hash TEXT NOT NULL,
  is_owner INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (email);

-- Only the SHA-256 hash of the 32-byte session token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

-- Instance-wide flags: signups_open ("0"|"1"), owner bookkeeping.
CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  language TEXT NOT NULL DEFAULT 'ms',
  theme TEXT NOT NULL DEFAULT 'system',
  push_germinate INTEGER NOT NULL DEFAULT 1,
  push_ab INTEGER NOT NULL DEFAULT 1,
  push_harvest INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

-- ---------------------------------------------------------------------------
-- Domain
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS hydro_systems (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('kratky', 'dwc', 'nft', 'wick')),
  total_slots INTEGER NOT NULL CHECK (total_slots >= 1),
  default_ab_interval_days INTEGER NOT NULL CHECK (default_ab_interval_days >= 1),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hydro_systems_user ON hydro_systems (user_id);

-- Built-in presets have user_id NULL + is_preset 1. Custom crops belong to a user.
CREATE TABLE IF NOT EXISTS crops (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  name_en TEXT NOT NULL,
  name_ms TEXT NOT NULL,
  is_preset INTEGER NOT NULL DEFAULT 0,
  germination_days INTEGER NOT NULL,
  seedling_days INTEGER NOT NULL,
  vegetative_days INTEGER NOT NULL,
  ab_interval_days INTEGER NOT NULL,
  notes_en TEXT,
  notes_ms TEXT,
  tone TEXT NOT NULL DEFAULT 'slate',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crops_user ON crops (user_id);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  system_id TEXT NOT NULL REFERENCES hydro_systems (id) ON DELETE CASCADE,
  crop_id TEXT NOT NULL REFERENCES crops (id),
  next_crop_id TEXT REFERENCES crops (id) ON DELETE SET NULL,
  slots_used INTEGER NOT NULL CHECK (slots_used >= 1),
  stage TEXT NOT NULL CHECK (
    stage IN ('germination', 'seedling', 'vegetative', 'ready_to_harvest', 'harvested')
  ),
  status TEXT NOT NULL CHECK (status IN ('active', 'completed', 'cancelled')),
  started_at INTEGER NOT NULL,
  transplanted_at INTEGER,
  stage_changed_at INTEGER NOT NULL,
  expected_harvest_at INTEGER NOT NULL,
  next_germinate_at INTEGER,
  next_ab_due_at INTEGER,
  parent_batch_id TEXT REFERENCES batches (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_batches_user ON batches (user_id);
CREATE INDEX IF NOT EXISTS idx_batches_system ON batches (system_id);
CREATE INDEX IF NOT EXISTS idx_batches_parent ON batches (parent_batch_id);
CREATE INDEX IF NOT EXISTS idx_batches_status ON batches (status);

-- `id` doubles as the client-generated id for offline-safe, idempotent log writes.
CREATE TABLE IF NOT EXISTS batch_logs (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batches (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  log_type TEXT NOT NULL CHECK (
    log_type IN ('stage_change', 'ab_topup', 'ai_scan', 'note', 'harvest')
  ),
  note TEXT,
  photo_r2_key TEXT,
  ai_health_status TEXT CHECK (
    ai_health_status IS NULL OR ai_health_status IN ('healthy', 'needs_attention', 'critical')
  ),
  ai_raw_json TEXT,
  amount_ml INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_batch_logs_batch ON batch_logs (batch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_batch_logs_user ON batch_logs (user_id, created_at);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'ms' CHECK (locale IN ('en', 'ms')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_push_subscriptions_endpoint ON push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user_id);
