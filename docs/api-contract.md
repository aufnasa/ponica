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
| Auth | Session cookie `ponica_session` (HttpOnly, `SameSite=Lax`, `Secure` on https, `Path=/`, 30 days). `POST /api/auth/sign-out` clears it. Missing/expired session → `401 AUTH_REQUIRED`. |
| Household | Data rows are owned by the household (the owner's user id). Members are accounts with the same `household_id`; all members read/write the same data. |
| Mutations | JSON requests must not be `text/plain`; same-origin check on non-GET (`Origin` if present). Loopback↔loopback origins are treated as same-origin so the Vite dev proxy (`localhost:5173` → `127.0.0.1:8787`) works; any non-loopback mismatch is rejected. |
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
while the instance has zero users; every later account is provisioned by the owner (see `/api/users`)
and completes first-login password setup. Household members share the owner's data.

### `POST /api/auth/sign-up` → `AuthResponse`
First-run only: `201`-style success when `users` is empty. Body `SignUpInput` (`email`, `password` ≥ 8,
optional `name`, `locale`). Creates the owner (`is_owner = 1`, `household_id = id`) and sets the
session cookie. Once any user exists → `403 SIGNUPS_LOCKED`; `409 EMAIL_TAKEN`; `429 RATE_LIMITED`.
There is no sign-ups toggle; turning registration on is not a feature.

### `POST /api/auth/identify` → `IdentifyResponse`
Public, rate limited (10/5 min per IP+email). Body `IdentifyInput` (`{ email }`). Returns
`{ "status": "password_required" | "setup_required", "name": string | null }` for accounts that exist.
Unknown email → `404 NOT_FOUND` (no registration path is offered; the UI tells the visitor to ask the
owner to add them).

### `POST /api/auth/set-password` → `AuthResponse`
Public, rate limited. Body `SetPasswordInput` (`{ email, password }`, password ≥ 8). Valid only for an
owner-provisioned account whose password is not set yet (`password_hash = ''` sentinel). Sets the hash,
creates the session cookie and returns the authenticated `AuthResponse`. `404 NOT_FOUND` unknown
account; `409 INVALID_INPUT` when a password already exists (use sign-in).

### `POST /api/auth/sign-in` → `AuthResponse`
Body `SignInInput`. `401 INVALID_CREDENTIALS` (same message for unknown email and wrong password, and
for invited accounts that have not set a password yet). Rate limited per IP+email (10 attempts /
5 minutes, KV).

### `POST /api/auth/sign-out` → `204`
Deletes the D1 session row and clears the cookie.

## Household members (owner-only)

All household members share the owner's systems, crops, batches, logs and photos.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/users` | — | `UsersResponse` (owner first, then members by `createdAt`) |
| POST | `/api/users` | `createUserSchema` (`email`, optional `name`) | `UserResponse` |
| DELETE | `/api/users/:id` | — | `204` |

- `GET`/`POST`/`DELETE` are owner-only (`403 FORBIDDEN`). POST creates an **invited** member:
  lowercased unique email (`409 EMAIL_TAKEN`), `password_hash = ''`, `is_owner = 0`,
  `household_id = owner.id`, default settings row. The member sets their password at first login via
  `/api/auth/identify` → `/api/auth/set-password`.
- `DELETE /api/users/:id` removes a member (not the owner) and their sessions/settings/subscriptions.
- Invitations are conveyed out-of-band (the owner tells the member); there is no email delivery.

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
Deleting a system cascades to its batches, logs and push-side data, and leaves R2 photos orphaned
(documented; not user-visible). `GET /api/systems/:id` returns `404 NOT_FOUND` for another user's id.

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

Rules:

- **Create batch.** `systemId` + `cropId` must belong to the caller. `slotsUsed` may not exceed the
  system's free slots (`409 SLOTS_EXCEEDED`). `startedAt` defaults to today (MYT) and may be a past
  date up to 365 days back; a future date is `400 INVALID_INPUT`. Dates are computed once with
  `computeBatchDates` (`expected_harvest_at`, `next_germinate_at`, `next_ab_due_at`) and stored.
  `stage` starts at `germination`; `parentBatchId` is only set by `start-nursery`.
- **start-nursery.** Zero-Gap 1-tap action: creates the linked child batch for the parent's planned
  `nextCropId` (default crop if none planned), same system, `slotsUsed` default 1, `parentBatchId` =
  parent, `startedAt` default today. The parent's `next_germinate_at` is retained for the record but
  `childBatchId` becomes non-null, so the task disappears. Returns both batches.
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

Flow: store to R2 `photos/{userId}/{batchId}/{timestamp}.{ext}` → `env.AI.run(env.AI_VISION_MODEL, …)`
with `buildAiPrompt(locale)` → validate with `parseAiScanResult` (shared). On success insert an
`ai_scan` log with `photo_r2_key`, `ai_health_status`, `ai_raw_json` and return `ScanResponse`
(`engine: "workers-ai"`, `suggestedStage` when the model's estimate differs from the stored stage).
If Workers AI reports a quota/rate-limit error: `429 AI_DAILY_LIMIT_REACHED` with
`retryAfterSeconds` until 00:00 UTC; the exact BM/EN copy lives in the web i18n. If the model returns
unparseable JSON: `503 AI_UNAVAILABLE` and no log is inserted (never fabricate a diagnosis). If the
binding is unavailable or an error occurs: `503 AI_UNAVAILABLE`.

Local development: when `DEV_MOCK_AI = "1"` in `.dev.vars`, the worker returns a deterministic
mock `ScanResponse` with `engine: "mock"` and the log's `ai_raw_json` marked
`{"mock": true, ...}` — never enabled in production.

### `GET /api/photos/:key{.+}`
`key` must start with `photos/{householdOwnerId}/` (the owner id of the caller's household), otherwise `404`. Returns the R2 object with
`Content-Type` from R2 metadata, `Cache-Control: private, max-age=31536000, immutable`, `ETag`.
Missing object → `404`.

## Push

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/push/vapid-public-key` | — | `VapidKeyResponse` |
| POST | `/api/push/subscribe` | `SubscribeInput` | `SubscribeResponse` |
| DELETE | `/api/push/subscribe` | `UnsubscribeInput` | `204` |
| POST | `/api/push/test` | — | `TestPushResponse` |

- VAPID keys are generated P-256 with Web Crypto on first request and persisted in KV
  (`vapid_keys`); the response is the raw uncompressed public key, base64url.
- One row per endpoint in `push_subscriptions` (unique endpoint; re-subscribing updates keys/locale).
- `/api/push/test` sends the localized test payload to the caller's subscriptions and prunes
  `404`/`410` endpoints.
- Cron (`0 0 * * *`, 08:00 MYT) builds one localized notification per due item
  (`germinate` / `ab_topup` / `harvest`) and fans it out to every **active member of that household**
  (owner + claimed members), respecting each member's push prefs and locale and their own devices;
  expired endpoints are pruned. It writes no domain rows.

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
- `DELETE /api/account`: requires `{confirm:"DELETE"}` and a valid session. A member deletes only their
  own account (sessions/settings/subscriptions; household data stays). The owner can delete the account
  only when no members remain; a sole owner's deletion removes the whole household (data, sessions,
  subscriptions). Owner with members → `409 INVALID_INPUT`.

## Cron

`export default { fetch, scheduled }` — `scheduled(controller, env, ctx)` runs the reminder job.
No HTTP surface; covered by worker unit tests of the pure reminder builder.

## CORS / CSRF

Same-origin deployment; no CORS headers. Non-GET requests with a JSON content type are protected by
`SameSite=Lax` plus an `Origin` check when the header is present. `/api/health` and
`/api/version` and `/api/auth/session` are public GETs.
