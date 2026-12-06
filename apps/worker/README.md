# `@ponica/worker` — single Cloudflare Worker

Hono 4 API + scheduled reminder job for Ponica, deployed as **one** Worker that also serves
the built Vite PWA through Cloudflare Workers Static Assets.

Contract of record: [`docs/api-contract.md`](../../docs/api-contract.md). Implementation
decisions and deviations: [`docs/implementation-notes.md`](../../docs/implementation-notes.md).
All request/response bodies and derived values come from `@ponica/shared`; the worker does
not invent agronomy or AI output.

## Layout

| Path | What lives there |
|---|---|
| `src/index.ts` | Hono app assembly, error envelope, SPA delegation via `env.ASSETS`, `scheduled()` cron |
| `src/middleware.ts` | per-request clock, same-origin + `text/plain` guard, session cookie → user |
| `src/routes/*` | auth/session/identify/set-password, household users, dashboard, systems, crops, batches + AI scan, photos, push, health/version/settings/account |
| `src/services/*` | household account rules, PBKDF2 password hashing, session tokens, KV rate limits, Workers AI mapping, Web Crypto Web Push (VAPID + RFC 8291), GitHub release checker, reminder builder |
| `src/db/` | hand-written SQL migration (`migrations/0001_init.sql`), Drizzle schema + typed queries, lazy preset seeding |
| `src/cron.ts` | daily reminder fan-out (localized payloads, per-user prefs, prune 404/410) |

## Local development

```bash
# from the repo root
pnpm install
pnpm --filter @ponica/web build          # static assets must exist for wrangler dev
pnpm db:migrate:local                    # apply src/db/migrations to .wrangler local D1
pnpm dev                                 # web on :5173 + worker on :8787 (vite proxies /api)
# or the built PWA on one port:
pnpm preview                             # build + wrangler dev --local --port 8787
```

The Worker boots with **no `.dev.vars`**: `APP_VERSION`, `AI_VISION_MODEL` and
`UPSTREAM_REPO` come from `wrangler.jsonc`. Optional overrides are documented in
[`.dev.vars.example`](.dev.vars.example):

- `PASSWORD_ITERATIONS` — PBKDF2 rounds (default `60000`, clamped `1000..1000000`; use
  `1000` for fast e2e runs).
- `DEV_MOCK_AI=1` — deterministic AI scan (`engine: "mock"`, stored JSON marked
  `{"mock":true,...}`). The local AI binding is remote-only, so `pnpm preview` without this
  returns `503 AI_UNAVAILABLE` on scan.
- `SESSION_SECRET` — accepted but optional (reserved for deployments that rotate secrets).
- `UPSTREAM_REPO` — set to the real `owner/repo` to make `/api/version` meaningful.

Reset local state (D1 + KV + R2 local emulation) with `rm -rf .wrangler/state` and re-run
`pnpm db:migrate:local`.

## Tests

```bash
pnpm --filter @ponica/worker typecheck    # tsc --noEmit (includes tests)
pnpm --filter @ponica/worker test         # vitest, node environment
```

Coverage is deliberately on the security- and math-sensitive parts: PBKDF2 hash/verify and
iteration parsing, session token hashing/cookie attributes, VAPID JWT signature verification
with the stored public key, RFC 8291 `aes128gcm` payload encryption decrypted back with the
`http_ece` devDependency, reminder builder localization/preferences, AI parse + 429/503 error
mapping, version-cache logic, KV rate limiting, image magic-byte sniffing, household account rules
(identify status, first-run-only sign-up, dataUserId resolution, owner member management,
account-deletion plans) and cron reminder fan-out to multiple household members.

## Secrets and bindings

`wrangler.jsonc` ships placeholders for the resources a self-hosted deployment creates once:

1. `wrangler d1 create ponica-db` → paste `database_id`.
2. `wrangler r2 bucket create ponica-photos` → bucket name/binding stays `PHOTOS`.
3. `wrangler kv namespace create KV` → paste `id`.

`pnpm deploy` applies D1 migrations with the **binding name** `DB`, so the database may be
renamed without changing scripts. VAPID keys are generated into KV on first
`GET /api/push/vapid-public-key`; no CLI tooling is needed.

## Auth model (invite-only household)

There is **no public registration**. The account model is:

1. **First run** (0 accounts): `POST /api/auth/sign-up` creates the sole owner
   (`isOwner: true`, `household_id = id`). Once any account exists the endpoint always
   returns `403 SIGNUPS_LOCKED`.
2. **Owner provisions members** in Tetapan → Akaun (`POST /api/users`, owner-only). A
   member row is created with `password_hash = ""` and is returned with `status: "invited"`.
3. **Member claims the account**: the login screen calls `POST /api/auth/identify`
   (`{ email }` → `{ status: "setup_required" | "password_required", name }`, `404` for
   unknown emails — never a registration path). For an invited account it then calls
   `POST /api/auth/set-password` (`{ email, password }` → `AuthResponse` + session cookie;
   `409` if a password is already set). `POST /api/auth/sign-in` rejects invited accounts
   like any invalid credential.
4. **Shared household data**: sessions for members resolve to the owner's account id
   (`dataUserId`). Systems, crops, batches, logs, dashboard, AI scans and photos are all
   scoped to that id, so every member sees and edits the same garden. Account-scoped data
   (`/api/settings`, `/api/push/*`) stays per member.
5. **`DELETE /api/account`**: a member leaves the household (their rows only, garden data
   stays); an owner with members gets `409 INVALID_INPUT` (remove members first); a sole
   owner deletes the whole household data tree. Owner-only member removal is
   `DELETE /api/users/:id` (sessions revoked).

## Manual API smoke flow

After `pnpm preview` (or `wrangler dev --port 8787 --var DEV_MOCK_AI:1`):

1. `GET /api/auth/session` → `{ authenticated: false, hasUsers: false }`.
2. `POST /api/auth/sign-up` → the first-run owner account.
3. `POST /api/users` (owner) → provision a member; `POST /api/auth/identify` →
   `setup_required`; `POST /api/auth/set-password` → member session (shared garden).
4. Create a system and a batch (`POST /api/systems`, `POST /api/batches`).
5. `GET /api/dashboard` → tasks/zero-gap; `POST /api/batches/:id/start-nursery`.
6. `PATCH /api/batches/:id/stage`, `POST /api/batches/:id/ab-topup`,
   `POST /api/batches/:id/notes`, `GET /api/batches/:id/logs`.
7. `POST /api/batches/:id/ai-scan` (multipart `file` + `locale`) → `engine: "mock"` locally.
8. `GET /api/push/vapid-public-key`, `POST /api/push/subscribe`, `POST /api/push/test`.

`wrangler dev --test-scheduled` exposes `GET /__scheduled?cron=0+0+*+*+*` to run the cron
handler locally.
