# Hono v5 upgrade study

**Status:** applied on 9 December 2026 — `apps/worker` pins `hono@5.0.0` and no `apps/worker/src` line
needed changing. The trial below was run first (then reverted) so the numbers could be reviewed; the same
gates were re-run after the real bump and returned identical results.
**Date:** 9 December 2026 · **v5.0.0 released:** 8 December 2026 (one day before this study).
**Scope:** the single Cloudflare Worker in `apps/worker` (API + cron + static-asset delegation).

---

## 1. Verdict

| Question | Answer |
|---|---|
| Can Ponica move to v5 without source changes? | **Yes.** Trial bump: `tsc --noEmit` clean, 153/153 tests pass (16 files), `wrangler deploy --dry-run` bundles. Zero lines of `apps/worker/src` needed changing. |
| Is anything in the v5 breaking list actually used here? | **No.** No runtime adapters, no JSX, no signed cookies, no `validator()`, no `app.mount()`/`app.fire()`, no `matchedRoutes`/`routePath`, no unkeyed `c.req.query()`, no non-`Error` throws. |
| Bundle cost | Slightly smaller: **1,198,229 → 1,181,175 bytes** for `index.js` (−17,054 B, −1.4%). |
| Risk remaining | Only `c.json(undefined)` (would now throw) and the freshness of a 1-day-old major. Both are covered by gates below. |
| Decision | **Applied:** `hono@5.0.0`, exact pin (pnpm's `--save-exact` did not stick under this workspace's config, so the manifest was set to `5.0.0` explicitly and the lockfile specifier re-synced). Rollback stays dependency-only. |

---

## 2. What v5 actually changes

v5 is a slimming release: the core package keeps the router/app/context, and the runtime-specific and deprecated surface moved out or was deleted. The four changes that matter to a Workers API:

1. **ESM only.** The CommonJS build is gone. On Node, `require('hono')` needs Node ≥ 22.12 (because Node 22.12 can `require()` ESM). TypeScript must resolve subpaths with `moduleResolution: "bundler" | "node16" | "nodenext"` — the legacy `"node"` (`node10`) mode cannot resolve `hono/cookie`.
2. **Runtime adapters are separate packages.** `hono/bun`, `hono/cloudflare-workers`, `hono/aws-lambda`, `hono/deno`, `hono/netlify`, `hono/vercel`, `hono/service-worker`, `hono/lambda-edge` → `@hono/*`. `hono/cloudflare-pages` is removed with no replacement. `hono/adapter` (`env()`, `getRuntimeKey()`) stays in core.
3. **Honest request typing.** `c.req.json()` → `Promise<unknown>` (was `any`); unkeyed `c.req.query()` / `c.req.queries()` → `Record<string, string | undefined>` (keys may be absent); `c.json()` throws `TypeError` for non-serializable values (`undefined`, functions, symbols) instead of emitting an empty body; non-`Error` throws from handlers/middleware now reach `app.onError` wrapped in an `Error` (`err.cause` holds the original) instead of escaping `app.fetch()`.
4. **Deprecated APIs removed.** `app.mount()` (→ `hono/mount` `mount()` middleware via `app.all('…/*', mount(handler))`), `app.fire()` (→ `fire()` from `@hono/service-worker`), `c.req.matchedRoutes` / `c.req.routePath` (→ `matchedRoutes()` / `routePath()` from `hono/route`), SSG hook options, `getColorEnabledAsync()`, `getQueryStrings()`, `checkOptionalParameter()`, `UnOfficalStatusCode` (→ `UnofficialStatusCode`), bearer-auth option names, serve-static `pathResolve`, `timingSafeEqual()` hash option.

Wildcard matching is now identical in every router (`/x*/y` matches `/x/y` and `/xz/y`; a mid-segment `*` like `/x*y` is literal; a bare `*` segment matches one non-empty segment), and an optional param after a wildcard (`/files/*/:name?`) is no longer supported. Signed cookies now include the cookie name in the signature, so v4-issued signed cookies fail verification (they read as missing; re-issue them).

Not relevant here but worth knowing: JSX attributes accept signals (`JSX.IntrinsicElements` attribute types are now `T | SignalLike<T>`), and v5 ships `defineHandler()` plus an agent-oriented Hono CLI 1.0.

---

## 3. Current usage inventory

`apps/worker/package.json`: `"hono": "5.0.0"` (exact pin; was `^4.13.23`). Single Hono dependency; `@hono/*` packages: none.

| Hono surface | Where | v5 status |
|---|---|---|
| `Hono`, `new Hono<AppEnv>()` | `src/index.ts`, 9 route modules | unchanged |
| `app.use("/api/*", …)` ×4 | `src/index.ts` | unchanged (trailing segment wildcard) |
| `app.route("/api/…", subApp)` ×9 | `src/index.ts` | unchanged |
| `app.notFound()`, `app.onError()` | `src/index.ts` (one each, root only) | unchanged |
| `MiddlewareHandler<AppEnv>` | `src/index.ts`, `src/middleware.ts` | unchanged |
| `HTTPException`, `ContentfulStatusCode` | `src/index.ts` | unchanged — `hono/http-exception` is a normal subpath; `hono/utils/*` is still exported (wildcard entry in the v5 export map, 70 subpaths) |
| `getCookie`, `setCookie`, `deleteCookie` | `src/middleware.ts`, `src/lib/http.ts` | unchanged (`hono/cookie` present; not signed cookies) |
| `c.json()`, `c.body(null, 204)`, `c.header()` | all routes | unchanged, see §6 |
| `c.req.json()`, `c.req.param()`, `c.req.header()`, `c.req.query("status")` | routes | unchanged (keyed query only) |
| `c.req.raw` / `c.env.ASSETS.fetch()` | `notFound` fallback | unchanged |
| Runtime adapters (`hono/cloudflare-workers`, …) | **none** | nothing to move |
| JSX / SSG / `validator()` / `@hono/zod-validator` | **none** (zod is called directly via `parseInput`/`readBody`) | nothing to move |
| `app.mount`, `app.fire`, `matchedRoutes`, `routePath`, signed cookies, `getColorEnabledAsync` | **none** | no call sites to fix |

Toolchain already satisfies the new requirements: root `engines.node: ">=22"`, CI on Node 22, `apps/worker` is `"type": "module"`, and `tsconfig.base.json` uses `"module": "ESNext"` + `"moduleResolution": "Bundler"`. Cloudflare Workers bundles ESM unconditionally, so the ESM-only change is invisible at runtime.

---

## 4. Breaking-change matrix for this repo

| v5 change | Exposed? | Required action |
|---|---|---|
| ESM only / no CJS build | No — `"type": "module"`, ESNext + Bundler resolution, Workers bundles ESM | none (do not add `require('hono')` anywhere; if a Node script ever needs it, Node ≥ 22.12) |
| Runtime adapters moved to `@hono/*` | No adapter imports | none |
| `hono/cloudflare-pages` removed | Not used (Workers static assets) | none |
| `c.req.json()` returns `unknown` | No — `src/lib/http.ts` already does `(await c.req.json()) as unknown` and validates with zod | none; the `as unknown` cast becomes redundant but harmless |
| `c.req.query()` unkeyed values may be `undefined` | No — only `c.req.query("status")` (typed `string \| undefined` in both versions) | none; keep new code keyed |
| Request body cached as one source | No repeated reads; `readJson` reads once per request | none |
| `c.json()` throws on non-serializable values | **Low but real** — 51 `c.json()` call sites, all passing typed response objects (`SessionResponse`, `BatchResponse`, …, or a `replayMutation` result) | none now; add a review rule: never `c.json(undefined)` / `c.json(possiblyUndefined)` — use `c.body(null, 204)` |
| Non-`Error` throws now reach `onError` (wrapped, `err.cause`) | No — every throw is `new ApiError` / `new HTTPException` / rethrow of an `Error` | none; behaviour improves (previously such a throw escaped `app.fetch()`) |
| Wildcard matching unified; bare `*` may match nothing | Only `/api/*`, and `/api` already reaches `notFound` in v4 **and** v5 (measured) | none |
| Optional param after a wildcard removed | No such route | none |
| Signed cookies include the cookie name | No signed cookies (opaque session token) | none |
| JSX signal attribute types | No server JSX | none |
| `app.mount()` removed | Not used | none |
| `app.fire()` removed | Not used | none |
| `c.req.matchedRoutes` / `routePath` removed | Not used | none |
| SSG hook options removed | Not used | none |
| `getColorEnabledAsync()` removed | Not used | none |
| `getQueryStrings()` / `checkOptionalParameter()` removed | Not used | none |
| `UnOfficalStatusCode` → `UnofficialStatusCode` | Not imported | none |
| Bearer-auth / serve-static option removals | Neither middleware used | none |
| `timingSafeEqual()` strings only | Not used | none |

One v4 behaviour this codebase documents stays true in v5 (measured): **headers set by middleware are not merged into a raw `Response` returned from a handler** (`docs/implementation-notes.md` §D9 note). `notFound` returning `ASSETS.fetch()` therefore still needs its own headers, and API JSON responses still pick up the security headers.

---

## 5. Trial and applied bump (measured)

Method: `pnpm --filter @ponica/worker add hono@5.0.0`, run the gates, then revert (`git checkout -- apps/worker/package.json pnpm-lock.yaml` + `pnpm install`, 4.6 s) so the numbers could be reviewed before committing to it. The bump was then applied for real and every gate re-run: typecheck 0, 16 files / 153 tests pass, dry-run bundle 1,181,175 B, `pnpm install --frozen-lockfile` clean.

| Gate | Command | Result |
|---|---|---|
| Install | `pnpm --filter @ponica/worker add hono@5.0.0` | ok, 11.3 s, `+1 -1` |
| Types | `pnpm --filter @ponica/worker typecheck` (`tsc --noEmit`, strict) | **0 errors — no code changes** |
| Tests | `pnpm --filter @ponica/worker test` (vitest, `app.request()`) | **16 files, 153 tests, all pass** |
| Bundle | `wrangler deploy --dry-run --outdir …` | ok; `index.js` **1,181,175 B** (v4: 1,198,229 B, −17,054 B / −1.4%) |
| Revert | lockfile + `pnpm install` | ok |

Environment: Node 22.22.3, pnpm 10.31.0, wrangler 4.171.0, `@cloudflare/workers-types` 5.x.

Package-level notes from the installed `5.0.0` manifest: `"type": "module"`, 70 export subpaths, `./utils/*` present (so `hono/utils/http-status` keeps resolving — confirmed by `tsc`), `./cookie`, `./http-exception`, `./mount`, `./route`, `./validator` present. `./package.json` is **not** exported (also true in 4.13.23): read the version from the lockfile or workspace manifest, not `require('hono/package.json')`.

---

### Runtime smoke and regression tests (after the bump)

`pnpm --filter @ponica/worker dev` (workerd, local D1/KV/R2 state, `DEV_MOCK_AI=1`), exercised with curl:

| Request | Result |
| --- | --- |
| `GET /api/health` | 200 `{ok:true,version:"1.0.0"}`, JSON, `no-store`, CSP/referrer/nosniff/frame headers present |
| `GET /api`, `GET /api/does-not-exist` | 404 JSON `NOT_FOUND` envelope, API headers, assets binding not consulted |
| `GET /api/settings`, `DELETE /api/account` (no cookie) | 401 `AUTH_REQUIRED` envelope |
| `POST /api/auth/sign-in` (wrong password) | 401 `INVALID_CREDENTIALS`; the 10th attempt in the window returns 429 with `Retry-After: 235` and `retryAfterSeconds: 235` in the body |
| `POST /api/push/test` with `Origin: https://evil.example` | 403 `FORBIDDEN` |
| `GET /batches/abc/scan` | 200 `text/html` SPA shell (`not_found_handling` fallback, `Sec-Fetch-Mode: navigate`) |
| `GET /cdn-cgi/local/scheduled` | 200, log line `cron reminder job complete {"reminders":0,...}` — `scheduled()` runs under v5 |

`apps/worker/src/app.test.ts` locks these behaviours into the suite (7 cases against the real exported
Worker, not a hand-mounted sub-app): security headers on JSON and on mapped errors, JSON 404 for `/api`
and unknown `/api/*`, SPA delegation outside `/api`, the authenticated `DELETE /api/account` 204 with an
empty body, `retry-after` mirrored in header + body, and a thrown **string** becoming the 500 `INTERNAL`
envelope (the one v5 runtime change that v4 would have let escape). Worker suite after adding it: 17 files
/ 160 tests.

## 6. Behaviour probes: v4.13.23 vs v5.0.0

Both versions loaded side by side in one throwaway app (`app.use('/api/*', mw)`, `onError` registered, `notFound` returning JSON), same requests:

| Probe | v4.13.23 | v5.0.0 | Matters here? |
|---|---|---|---|
| `GET /api` (wildcard with empty tail) | 404 → `notFound` | 404 → `notFound` | no |
| `GET /api/nope` | 404 → `notFound` | 404 → `notFound` | no |
| Middleware ran for `/api` | yes | yes | no |
| `throw 'plain-string'` | **escaped `app.request()`** (`THREW String`) | 500 → `onError` | no (all throws are `Error`s) |
| `throw { code: 'X' }` | escaped | 500 → `onError` | no |
| `c.json(undefined)` | 200, empty body | **500 → `onError` (TypeError)** | audited: all 51 call sites pass typed objects |
| `c.body(null, 204)` | 204 | 204 | no |
| Unkeyed `c.req.query()` with a missing key | key absent | key absent (type now includes `undefined`) | no (keyed only) |
| `c.header()` from middleware on a `c.json()` response | present | present | no |
| `c.header()` on a raw `new Response()` returned from a handler | **dropped** | **dropped** | known, documented in implementation notes |
| `throw new HTTPException(401, { message })` through our `onError` | 401 + mapped envelope | 401 + mapped envelope | no |
| Two `onError` handlers registered | last one handles | last one handles | no (single handler, root app) |

The only two rows that can change production behaviour are `c.json(undefined)` (now a 500, previously an empty 200 — which would already have been a contract bug) and non-`Error` throws (now caught instead of escaping the Worker). Neither exists in the codebase today.

---

## 7. Implementation plan

Dependency-only change; no source edits are expected. If a gate fails, stop and record it — do not start rewriting routes.

1. **Pre-flight (on `main`, tree clean).**
   ```bash
   git status --short          # expect empty
   pnpm --filter @ponica/worker test
   ```
2. **Bump with an exact pin** (deliberate deviation from the repo's caret habit: a 1-day-old major):
   ```bash
   pnpm --filter @ponica/worker add hono@5.0.0 --save-exact
   ```
   Done. Note: `--save-exact` still wrote `^5.0.0` (this workspace's `.npmrc` has no `save-exact`, and the
   flag did not override it here), so `apps/worker/package.json` was set to `"hono": "5.0.0"` directly and
   `pnpm install` re-synced the lockfile specifier; `pnpm install --frozen-lockfile` passes.
3. **Gates, all four:**
   ```bash
   pnpm --filter @ponica/worker typecheck
   pnpm --filter @ponica/worker test
   pnpm --filter @ponica/worker exec wrangler deploy --dry-run --outdir ../worker-dist
   pnpm --filter @ponica/web typecheck   # sanity: shared types unaffected
   ```
4. **Runtime smoke** (`pnpm dev`): sign in, Hari Ini loads, batch detail + AI scan, settings save, `POST /api/push/test`, `DELETE /api/account` on a throwaway member (expects 204), plus `GET /api/nonexistent` (JSON 404 envelope) and a non-API deep link (SPA shell via `ASSETS.fetch`). Verify `retry-after` still appears on a rate-limited response — that header is set in `onError` before `c.json()`, the one place where header/response ordering could drift.
5. **Docs — done with the bump:** `apps/worker/src/index.ts` header comment, `docs/implementation-notes.md`
   ("Hono 5 on a single Cloudflare Worker") and the README stack line now say Hono 5. `docs/technical-spec.md`
   only says "Hono", nothing to change.
6. **Commit** (repo style): `chore(deps): hono v5` with the measured results in the body.

Acceptance: gates 0/fail-free, response envelope identical for `/api/*` (404 JSON, `HTTPException` mapping, rate-limit `retry-after`), `scheduled()` still exported and running, bundle not larger than v4.

### Rollback

Purely a dependency revert — no source is coupled to v4:

```bash
git checkout -- apps/worker/package.json pnpm-lock.yaml
pnpm install
```

Measured at 4.6 s. Cloudflare keeps the previous deployment; `wrangler rollback` covers the Worker side.

---

## 8. Timing and pinning

- `5.0.0` is one day old. The repo has no `@hono/*` adapters, no JSX and no validators, so the usual early-major breakage surface (adapters, JSX types, SSG) is absent.
- Prefer `--save-exact 5.0.0` for the first bump, then move to `^5.0.x` after one or two patch releases land; the lockfile already makes installs deterministic, the pin only guards `pnpm add`/updates.
- Nothing in this codebase depends on v4-only typings (`c.req.json()` was already treated as `unknown`, query access is keyed), so there is no reason to stay on v4 for type reasons.

---

## 9. Optional v5 features, not required for the bump

| Feature | Why it might matter later |
|---|---|
| `defineHandler()` | Typed handler helper; could replace the hand-rolled `AppContext` + `readBody` pattern if it offers better context inference. Not needed today. |
| `hono/route` (`routePath()`, `matchedRoutes()`) | Useful for request logging/tracing (route templates instead of raw paths) once structured logging lands. |
| `hono/mount` | Only if a non-Hono handler (e.g. a Durable Object worker) ever needs mounting. |
| Hono CLI 1.0 / agent skills | Local scaffolding for new routes; no runtime impact. |

---

## 10. References

- Migration guide — <https://hono.dev/docs/guides/migrating-to-v5>
- `MIGRATION.md` (v5 section) — <https://github.com/honojs/hono/blob/main/docs/MIGRATION.md>
- v5.0.0 release — <https://newreleases.io/project/github/honojs/hono/release/v5.0.0>
- v4→v5 behaviour write-up (RC, measured) — <https://dev.to/tanahiro2010/i-tried-hono-v5-rc-what-changed-from-v4-and-what-breaks-2fl4>
