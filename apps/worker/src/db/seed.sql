-- Ponica seeds nothing at deploy time: crop presets are inserted lazily and idempotently
-- from @ponica/shared CROP_PRESETS on the first crop/dashboard/batch request
-- (implementation-notes D11). This file exists so `wrangler d1 execute DB --file=...`
-- has a valid no-op seed script.
SELECT 1;
