# Ponica API contract (v1)

This is the implementation contract between `apps/web` and `apps/worker`. It follows
[`technical-spec.md`](technical-spec.md) §7; response shapes are shared TypeScript types from
`packages/shared/src/types.ts`, so the two apps cannot drift silently. Request/response bodies are
validated with the zod schemas in `packages/shared/src/schemas.ts` unless noted.

## Conventions

| Topic | Rule |
|---|---|
| Base | All endpoints under `/api`. Non-API paths are served from Workers Static Assets (SPA fallback). |
| Content type | JSON in, JSON out, except `POST /api/batches/:id/ai-scan` (multipart) and photo GET (image bytes). |
| Timestamps | Unix epoch **milliseconds** everywhere in JSON. Calendar days are MYT (UTC+8). |
| Auth | Session cookie over HTTPS is `__Host-ponica_session` (`Secure`, HttpOnly, `SameSite=Lax`, `Path=/`, no `Domain`, 30 days); plain-HTTP local dev uses the unprefixed `ponica_session` because the `__Host-` prefix requires `Secure`. `POST /api/auth/sign-out` clears both names. Missing/expired session → `401 AUTH_REQUIRED`. |
| Household | Data rows are owned by the household (the owner's user id). Members are accounts with the same `household_id`; all members read/write the same data. |
| Mutations | JSON requests must not be `text/plain`; same-origin check on non-GET (`Origin` if present). Loopback↔loopback origins are treated as same-origin so the Vite dev proxy (`localhost:5173` → `127.0.0.1:8787`) works; any non-loopback mismatch is rejected. |
| Passwords | Minimum 12 characters (max 200) for owner sign-up and member activation. Stored as PBKDF2-SHA256 (`pbkdf2-sha256$<iterations>$<salt>$<hash>`, per-user 16-byte salt, 32-byte key). Iterations come from `PASSWORD_ITERATIONS` (default **100 000**, which is also the Workers Web Crypto PBKDF2 maximum) and are clamped to 10 000–100 000; values above the cap throw at runtime. |
| Invite tokens | Owner provisioning returns a 32-byte single-use token **once**. Only its SHA-256 hash (`users.invite_token_hash`) and a 7-day expiry (`users.invite_expires_at`) are stored. The member proves possession when claiming the account; a claimed/expired token can never be replayed. |
| Rate limits | D1 `rate_limits` table: one atomic `INSERT … ON CONFLICT … RETURNING` per bucket (no KV read-modify-write race). Login-class endpoints (`identify`, `set-password`, `sign-in`) count a per-IP+e-mail bucket **and** an aggregate per-IP bucket; limited requests get `429 RATE_LIMITED` with `Retry-After`. |
| Security headers | Every `/api/*` **JSON** response sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` and `Cache-Control: no-store`; HSTS `max-age=31536000; includeSubDomains` is added when the request arrived over HTTPS. The authenticated photo proxy is a raw R2 stream and sets its own `Content-Type`, `Cache-Control: private, max-age=31536000, immutable` and `ETag`. The built PWA shell ships a static `_headers` policy (CSP, nosniff, no-referrer, frame-deny, `Permissions-Policy`, HSTS) that Cloudflare Static Assets applies. |
| Audit log | Auth, membership and destructive account events are appended to the D1 `audit_events` table (best-effort; an audit write failure never fails the request). Events: `owner.signup`, `auth.signin.success`/`failure`, `auth.signout`, `invite.created`/`claimed`, `member.removed`, `account.deleted`, `push.subscribed`/`unsubscribed`. Only account id, event name, optional source IP and a short non-secret detail are recorded — never passwords, tokens, session ids or e-mail bodies. Retention is 90 days (purged by the daily cron), alongside rate-limit rows that are removed about an hour after their window. There is no public read API; operators inspect D1. |
| Errors | `{ "error": { "code": ApiErrorCode, "message": string, "retryAfterSeconds"?: number } }` |
| Idempotency | Log-writing endpoints accept an optional `clientId` (UUID). The log row uses it as primary key: replaying the same request after an offline queue flush is a no-op and returns the stored row. |
| Locale | The client sends its UI locale where content is generated (`locale` in AI-scan form, subscription record). Stored user settings are the fallback. |
| Versioning | `/api/version` is public. Everything else requires auth, including `/api/photos/*`. |

Status code mapping:

| Code | HTTP |
|---|---|
| `AUTH_REQUIRED` | 401 |
| `INVALID_CREDENTIALS` | 401 |
| `SIGNUPS_LOCKED` / `FORBIDDEN` | 403 |
| `NOT_FOUND` | 404 |
| `EMAIL_TAKEN` / `SLOTS_EXCEEDED` / `INVALID_INPUT` | 400 or 409 (validation 400, state conflict 409) |
| `UPLOAD_TOO_LARGE` | 413 |
| `UNSUPPORTED_IMAGE` | 415 |
| `RATE_LIMITED` | 429 (+ `retryAfterSeconds`) |
| `AI_DAILY_LIMIT_REACHED` | 429 (+ `retryAfterSeconds` until 00:00 UTC, code fixed by spec §6.4) |
| `AI_UNAVAILABLE` | 503 |
| `INTERNAL` | 500 |

## Auth and session

### `GET /api/auth/session`
Public. Returns `SessionResponse`:
```json
{
  "authenticated": true,
  "user": { "id": "…", "email": "…", "name": "…", "isOwner": true, "status": "active", "createdAt": 0 },
  "settings": { "language": "ms", "theme": "system",
                "pushGerminate": true, "pushAb": true, "pushHarvest": true },
  "hasUsers": true
}
```
Anonymous → `{ "authenticated": false, "user": null, "settings": null, "hasUsers": bool }` with HTTP 200.
`user.status` is `active` or `invited` (invited = owner-provisioned, password not set yet; invited
accounts cannot hold a session).

**Registration model:** there is **no public registration**. The owner account can only be created
while the instance has zero users; every later account is provisioned by the owner (see `/api/users`),
who receives a single-use **invite token** to hand to the member out-of-band. The member claims the
account with that token and chooses their own password. Household members share the owner's data.
Sign-in, session and first-password steps append audit events (see Conventions).

### `POST /api/auth/sign-up` → `AuthResponse`
First-run only. Body `SignUpInput` (`email`, `password` **≥ 12**, optional `name`, `locale`). Creates
the owner (`is_owner = 1`, `household_id = id`) and sets the session cookie. The insert is a single
conditional `INSERT … SELECT … WHERE NOT EXISTS (SELECT 1 FROM users)` statement, so two concurrent
first requests cannot both create an owner. Once any user exists → `403 SIGNUPS_LOCKED`;
`409 EMAIL_TAKEN`; `429 RATE_LIMITED` (10 attempts / 5 min per IP). There is no sign-ups toggle;
turning registration on is not a feature. Audit: `owner.signup`.

### `POST /api/auth/identify` → `IdentifyResponse`
Public, rate limited (per-IP+e-mail 10/5 min **and** aggregate per-IP 60/5 min). Body
`IdentifyInput` (`{ email }`). Returns **status only** —
`{ "status": "password_required" | "setup_required" }` — for accounts that exist; no display name or
other account data is returned. Unknown email → `404 NOT_FOUND` (no registration path is offered; the
UI tells the visitor to ask the owner to add them).

### `POST /api/auth/set-password` → `AuthResponse`
Public, rate limited (same two buckets as `identify`). Body `SetPasswordInput`
(`{ email, password ≥ 12, inviteToken }`). The token is the proof of invitation: it must match the
stored SHA-256 hash and be unexpired (7 days), and the account must still be `invited`
(`password_hash = ''` sentinel). The claim is one conditional `UPDATE … WHERE password_hash = '' AND
invite_token_hash = ?`, so a token is single-use even under concurrent requests. On success the hash is
set, the token fields are cleared, a session is created and the authenticated `AuthResponse` is
returned. Audit: `invite.claimed`.

| Case | Response |
|---|---|
| Unknown account, not invited, wrong token, or expired token | `404 NOT_FOUND` (one generic message — no account/token enumeration) |
| Token was already claimed concurrently (0 rows updated) | `409 INVALID_INPUT` |

### `POST /api/auth/sign-in` → `AuthResponse`
Body `SignInInput`. `401 INVALID_CREDENTIALS` (same message for unknown email and wrong password, and
for invited accounts that have not set a password yet — a dummy PBKDF2 verification keeps timing
flat). Rate limited with the same two buckets (10/5 min per IP+e-mail, 60/5 min per IP). Audit:
`auth.signin.success` / `auth.signin.failure`.

### `POST /api/auth/sign-out` → `204`
Deletes the D1 session row and clears both cookie names (`__Host-ponica_session` and
`ponica_session`). Audit: `auth.signout`.

## Household members (owner-only)

All household members share the owner's systems, crops, batches, logs and photos.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/users` | — | `UsersResponse` (owner first, then members by `createdAt`; never includes invite material) |
| POST | `/api/users` | `createUserSchema` (`email`, optional `name`) | `CreateUserResponse` |
| DELETE | `/api/users/:id` | `deleteMemberSchema` (`{confirm:"DELETE"}`) | `204` |

- `GET`/`POST`/`DELETE` are owner-only (`403 FORBIDDEN`). POST creates an **invited** member:
  lowercased unique email (`409 EMAIL_TAKEN`), `password_hash = ''`, `is_owner = 0`,
  `household_id = owner.id`, default settings row.
- **Invite token.** `POST` returns
  `{ "user": User, "inviteToken": string, "inviteExpiresAt": number }` — the raw token is generated
  (32 random bytes, base64url) and returned **exactly once**; only its SHA-256 hash is stored, with a
  7-day expiry. `GET /api/users` never returns it again. Convey it to the member out-of-band; the web
  app builds a one-time claim link `/masuk?email=<email>&invite=<token>` that prefills the claim form
  (the member can also paste the code). The member claims the account via
  `POST /api/auth/set-password`; `404` on a wrong/expired/consumed token and `409` on a lost claim race
  are documented there. There is no e-mail delivery.
- **Re-invite.** There is no separate re-invite endpoint: remove the member (below) and provision them
  again with `POST`, which mints a fresh token.
- `DELETE /api/users/:id` requires the JSON body `{ "confirm": "DELETE" }` (server-side confirmation for
  a destructive action; the UI confirms too). It removes a member (never the owner) together with their
  account-scoped rows (sessions, settings, push subscriptions), while the household garden data is
  untouched. Unknown ids, the owner, or a member from another household → `404 NOT_FOUND`.
  Audit: `member.removed` (and `invite.created` on POST).

## Today / dashboard

### `GET /api/dashboard` → `DashboardResponse`
One request for the Hari Ini screen: `now`, `todayKey`, `tasks` (due + overdue only, overdue first),
active `batches`, `zeroGap` succession items, `recentLogs` (3 newest), `systems`, `systemCount`,
`stats`. Computed with `deriveTasks` / `deriveZeroGap` / `deriveSystemViews` / `deriveStats` from
`@ponica/shared`. Preset crops are seeded lazily (idempotent).

## Hydroponic systems

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/systems` | — | `SystemsResponse` |
| POST | `/api/systems` | `CreateSystemInput` | `SystemResponse` |
| GET | `/api/systems/:id` | — | `SystemDetailResponse` (system + its batches) |
| PATCH | `/api/systems/:id` | `UpdateSystemInput` | `SystemResponse` |
| DELETE | `/api/systems/:id` | — | `204` |

`totalSlots` cannot be lowered below the slots used by active batches (`409 INVALID_INPUT`).
All system/crop/batch/photo rows belong to the household: they are scoped by the owner id, so every
household member sees and edits the same garden data.
Deleting a system cascades to its batches and logs, and purges its R2 photo objects in bounded batches
(list pages of 1 000, delete chunks of 100). R2 cleanup is best-effort: a failure is logged and does
not fail the request. `GET /api/systems/:id` returns `404 NOT_FOUND` for another user's id.

## Crops

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/crops` | — | `CropsResponse` (presets + caller's custom crops) |
| POST | `/api/crops` | `CreateCropInput` | `CropResponse` |
| PATCH | `/api/crops/:id` | `UpdateCropInput` | `CropResponse` |
| DELETE | `/api/crops/:id` | — | `204` |

Presets cannot be edited or deleted (`403 FORBIDDEN`). A custom crop still referenced by a batch or a
planned `next_crop_id` returns `409 INVALID_INPUT` with a message naming the batch.

## Batches and logs

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/batches?status=active\|ready\|completed\|all` | — | `BatchesResponse` |
| POST | `/api/batches` | `CreateBatchInput` | `BatchResponse` |
| GET | `/api/batches/:id` | — | `BatchResponse` |
| PATCH | `/api/batches/:id` | `UpdateBatchInput` | `BatchResponse` |
| POST | `/api/batches/:id/start-nursery` | `StartNurseryInput` | `StartNurseryResponse` |
| POST | `/api/batches/:id/cancel` | `CancelBatchInput` | `BatchResponse` |
| PATCH | `/api/batches/:id/stage` | `AdvanceStageInput` | `BatchMutationResponse` |
| POST | `/api/batches/:id/ab-topup` | `AbTopUpInput` | `BatchMutationResponse` |
| POST | `/api/batches/:id/notes` | `NoteInput` | `LogResponse` |
| GET | `/api/batches/:id/logs` | — | `LogsResponse` (newest first) |
| DELETE | `/api/batches/:id/logs/:logId` | — | `204` |

Rules:

- **Create batch.** `systemId` + `cropId` must belong to the caller. `slotsUsed` may not exceed the
  system's free slots (`409 SLOTS_EXCEEDED`); the capacity check and the write are one conditional
  `INSERT … SELECT`, so two concurrent creates cannot oversubscribe the system. `startedAt` defaults
  to today (MYT) and may be a past date up to 365 days back; a future date is `400 INVALID_INPUT`.
  Dates are computed once with `computeBatchDates` (`expected_harvest_at`, `next_germinate_at`,
  `next_ab_due_at`) and stored. `stage` starts at `germination`; `parentBatchId` is only set by
  `start-nursery`.
- **start-nursery.** Zero-Gap 1-tap action: creates the linked child batch for the parent's planned
  `nextCropId` (default crop if none planned), same system, `slotsUsed` defaults to the parent's
  `slotsUsed` (the succession takes over the same growing slots), `parentBatchId` = parent,
  `startedAt` default today. Capacity is checked excluding the parent's own slots, so a full system
  can still start its nursery successor; an explicit `slotsUsed` must fit alongside the other active
  batches once the parent's slots are replaced. While the parent is active, the nursery child does not
  count toward the system's occupied slots (it is still in the nursery tray); after the parent is
  harvested or cancelled, the child takes over its slots. The parent's `next_germinate_at` is retained
  for the record but `childBatchId` becomes non-null, so the task disappears. Returns both batches. The
  insert is one conditional statement guarded by "parent still active" and "no child yet"; the
  partial unique index on `parent_batch_id` is the backstop, and a lost race returns the documented
  `409 INVALID_INPUT` ("already has a nursery batch").
- **Delete log.** Removes one log row from the household's batch together with its R2 photo object
  (best-effort; D1 is authoritative). The read + delete are scoped by household owner, batch id and log
  id, so a log from another batch/household is `404 NOT_FOUND`. Deletion is **log-only**: it never
  rewrites the batch's stage, dates, AB schedule or the other logs — deriving past state from a ledger
  row would invent history. Any household member may delete, like every other garden write. No audit
  event is emitted (product data, not a security event).
- **stage.** Target must be the next stage, or `harvested` from any active stage. Skipping a stage is
  `400 INVALID_INPUT`. Advancing writes a `stage_change` log; `harvested` writes a `harvest` log, sets
  `status = completed`, and frees the slots. `stageChangedAt` updates to the change timestamp.
- **ab-topup.** Writes an `ab_topup` log (optional `note`, `amountMl`) and reschedules
  `next_ab_due_at = startOfMytDay(now) + crop.abIntervalDays`.
- **cancel.** Sets `status = cancelled` on an active batch and frees its slots; due tasks and
  reminders stop immediately. Completed/cancelled batches return `409 INVALID_INPUT`. An optional
  `note` is stored as a `note` log (no new log type is invented).
- **logs.** Newest first, include `photoUrl` (see photo section). `ai_scan` rows carry `aiHealthStatus` and
  `aiRawJson`.

## AI photo scan

### `POST /api/batches/:id/ai-scan`
`multipart/form-data` with:

| Field | Type | Rule |
|---|---|---|
| `file` | File | `image/webp`, `image/jpeg`, `image/png`; ≤ 2 MB (client compresses to ≤ 1024 px WebP ~80%) |
| `locale` | `en` \| `ms` | language of the returned text and stored prompt |

Flow (R2 is only touched after the model has produced a usable result, so failed scans leave no
orphan objects):

1. Authenticate and load the batch with household scoping; validate the multipart upload
   (`Content-Length`, `multipart/form-data`, declared MIME + magic-byte sniff, ≤ 2 MB).
2. Run `env.AI.run(env.AI_VISION_MODEL, …)` with `buildAiPrompt(locale)` on the in-memory buffer and
   validate the output with `parseAiScanResult` (shared).
3. On success, write the image to R2 `photos/{householdOwnerId}/{batchId}/{timestamp}.{ext}` and insert
   an `ai_scan` log with `photo_r2_key`, `ai_health_status`, `ai_raw_json`; return `ScanResponse`
   (`engine: "workers-ai"`, `suggestedStage` when the model's estimate differs from the stored stage).
   The object is written after inference; if the log insert then fails, the object is deleted again
   (best effort) so no orphan photo is left behind.
4. On failure, no object is written and no log row is inserted:
   - Workers AI quota/rate-limit → `429 AI_DAILY_LIMIT_REACHED` with `retryAfterSeconds` until 00:00
     UTC; the exact BM/EN copy lives in the web i18n.
   - Unparseable model JSON or binding unavailable → `503 AI_UNAVAILABLE` (never fabricate a diagnosis).
   - Repeated calls are bounded by the account rate limit (`AI_SCAN_RATE_LIMIT`, 30 requests / 5 min)
     → `429 RATE_LIMITED`.

Local development: when `DEV_MOCK_AI = "1"` in `.dev.vars`, the worker returns a deterministic
mock `ScanResponse` with `engine: "mock"` and the log's `ai_raw_json` marked
`{"mock": true, ...}` — never enabled in production.

### `GET /api/photos/:key{.+}`
`key` must start with `photos/{householdOwnerId}/` (the owner id of the caller's household), otherwise
`404`. The response is the raw R2 object stream with `Content-Type` from R2 metadata,
`Cache-Control: private, max-age=31536000, immutable` and `ETag` (this is the one API endpoint that
does not go through the JSON response path). Missing object → `404`.

## Push

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/push/vapid-public-key` | — | `VapidKeyResponse` |
| POST | `/api/push/subscribe` | `SubscribeInput` | `SubscribeResponse` |
| DELETE | `/api/push/subscribe` | `UnsubscribeInput` | `204` |
| POST | `/api/push/test` | — | `TestPushResponse` |

- VAPID keys are generated P-256 with Web Crypto on first request and persisted in KV
  (`vapid_keys`); the response is the raw uncompressed public key, base64url.
- **Endpoint allowlist (SSRF guard).** `POST /api/push/subscribe` validates the endpoint before it is
  stored: `https:` only, standard port 443 (or default), no embedded credentials, no IP-address hosts,
  length ≤ 600, and the host must be (a subdomain of) an official browser push service —
  `fcm.googleapis.com`, `android.googleapis.com`, numbered Chrome shards `jmtN.google.com`,
  `push.services.mozilla.com`, `push.apple.com` or `notify.windows.com`. Anything else →
  `400 INVALID_INPUT`. The same validation runs again before every outbound send, so a tampered
  stored row can never become an SSRF request.
- **Subscription cap + rebind guard.** At most **10** push subscriptions per account
  (`409 INVALID_INPUT` beyond the cap). One row per endpoint (unique endpoint); re-subscribing from the
  same account updates keys/locale, but an endpoint already owned by *another* account is never
  rebound — `409 INVALID_INPUT` with a message that does not reveal the owning account. Subscription
  writes are rate limited to 20/hour per account.
- `/api/push/test` sends the localized test payload to the caller's subscriptions and prunes
  `404`/`410` endpoints plus rows created before the current VAPID keypair (they cannot be valid).
  The response is `TestPushResponse` = `{ sent, registered, failed, gone, stale }`, so the client can
  tell "no device" (`registered: 0`) from "delivery rejected" (`failed > 0`) instead of guessing.
  Rate limited (`PUSH_TEST_RATE_LIMIT`, 5 requests / min) so repeated tests cannot fan out unbounded
  outbound sends. Audit: `push.subscribed` / `push.unsubscribed`.
- Outbound push POSTs never follow redirects (`redirect: "manual"`; any 3xx is a delivery failure)
  and abort after a 5 s timeout, so a slow or misbehaving push service cannot hang a request or the
  cron invocation. `redirect: "error"` is rejected by the Workers runtime unless the
  `fetch_redirect_error` compatibility flag is enabled — it throws before the POST is sent.
- Cron (`0 0 * * *`, 08:00 MYT) builds one localized notification per due item
  (`germinate` / `ab_topup` / `harvest`) and fans it out to every **active member of that household**
  (owner + claimed members), respecting each member's push prefs and locale and their own devices;
  expired endpoints are pruned. It writes no domain rows. The per-run send budget and truncation
  logging are documented under Cron below.

## Settings, version, account

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/settings` | — | `SettingsResponse` |
| PATCH | `/api/settings` | `UpdateSettingsInput` | `SettingsResponse` |
| GET | `/api/version` | — | `VersionResponse` (public) |
| DELETE | `/api/account` | `deleteAccountSchema` (`{confirm:"DELETE"}`) | `204` |

- `PATCH /api/settings`: language/theme/push prefs for the caller (per account, not shared). Persisted
  server-side and echoed to the client.
- `GET /api/version`: `current` from `env.APP_VERSION`; checks
  `https://api.github.com/repos/{env.UPSTREAM_REPO}/releases/latest` with an ETag and caches the
  result in KV for 24 h (`release_cache`). Network failure → `latest: null`, `updateAvailable: false`.
- `DELETE /api/account`: requires the JSON body `{ "confirm": "DELETE" }` and a valid session. A member
  deletes only their own account (sessions/settings/subscriptions; household data stays). The owner can
  delete the account only when no members remain; a sole owner's deletion removes the whole household
  (data, sessions, subscriptions) and purges its R2 photo objects in bounded batches. Owner with
  members → `409 INVALID_INPUT`. Audit: `account.deleted` (the account's own prior audit rows are
  removed with the account; the deletion event itself is kept).

## Cron

`export default { fetch, scheduled }` — `scheduled(controller, env, ctx)` runs the reminder job.
No HTTP surface; covered by worker unit tests of the pure reminder planner.

- The job fans out one localized notification per due item per household member, respecting each
  member's preferences, locale and subscriptions. Ordering is deterministic so a truncated run always
  stops at the same tail.
- **Per-run send budget:** at most 40 outbound push sends per cron run (Cloudflare Workers Free allows
  50 subrequests; the job keeps headroom for D1/KV work). The run result is
  `{ reminders, sent, pruned, skipped, truncated }`; `skipped` counts deliveries held back and
  `truncated` flags that the budget shortened the run. The next daily run attempts whatever is still
  due.
- Expired endpoints (`404`/`410`) are pruned. D1 `IN (…)` queries are chunked to at most 90 bound
  parameters so a large household cannot hit D1's bound-parameter limit.
- **Housekeeping** runs after the fan-out (even if it throws): rate-limit rows whose window ended more
  than an hour ago are deleted and `audit_events` rows older than 90 days are purged. Both are
  best-effort and logged.

## CORS / CSRF

Same-origin deployment; no CORS headers. Non-GET requests with a JSON content type are protected by
`SameSite=Lax` plus an `Origin` check when the header is present. `/api/health` and
`/api/version` and `/api/auth/session` are public GETs. JSON API responses carry the security headers
listed in Conventions (the photo proxy is the raw-stream exception), and the session cookie uses the
`__Host-` prefix over HTTPS.
