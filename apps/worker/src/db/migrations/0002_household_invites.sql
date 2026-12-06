-- Household model (invite-only accounts).
--
-- Ponica has no public registration: the first run creates the owner, and the owner
-- provisions household members from Tetapan → Akaun. Members choose their password on
-- their first login (until then `users.password_hash` is the empty-string sentinel).
--
-- `household_id` points every account at the owner account whose garden data it shares;
-- the owner's own row points at itself. Existing single-user installs backfill to self,
-- so their data-scoping behaviour is unchanged (data rows already carry the owner id).

ALTER TABLE users ADD COLUMN household_id TEXT;

UPDATE users SET household_id = id WHERE household_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_users_household ON users (household_id);
