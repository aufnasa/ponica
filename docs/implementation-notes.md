# Ponica implementation notes (as built)

Companion to [`technical-spec.md`](technical-spec.md) (product + stack) and
[`design-system.md`](design-system.md) (visual contract). This file records the decisions taken
while the code was written, so the next engineer does not have to reverse-engineer them. Where the
proposed docs and the code disagree, **this file wins until the proposed docs are updated**.

## 1. Stack as built

- **Monorepo:** pnpm workspaces → `@ponica/shared`, `@ponica/web`, `@ponica/worker`.
- **Web:** Vite 8 + React 19 + TypeScript strict, TanStack Router (code-based route tree) +
  TanStack Query, i18next/react-i18next, own CSS (tokens + system + feature files), Workbox
  `injectManifest` service worker via `vite-plugin-pwa`, self-hosted Manrope variable font.
- **Worker:** Hono 4 on a single Cloudflare Worker. D1 (Drizzle ORM for queries, hand-written SQL
  migrations), R2 for photos, KV for VAPID keys + version cache + rate limits, Workers AI for the
  photo scan, Cron Trigger for reminders, Workers Static Assets for the PWA.
- **Shared:** domain types, zod schemas, zero-gap scheduler math, crop/method presets, task
  derivation, AI prompt/JSON parsing, version comparison, id helpers. No runtime dependencies
  beyond `zod`.

## 2. Decisions and deviations from the proposed spec

| # | Decision | Why |
|---|---|---|
| D1 | **Session auth implemented in the Worker, not Better Auth.** `user` + `session` tables, PBKDF2-SHA256 password hashes (iteration count from `PASSWORD_ITERATIONS`, default 60 000), SHA-256 session-token hashes in D1, HttpOnly `ponica_session` cookie, first-user-owner lock, KV login rate limit. The `/api/auth/*` surface is documented in `api-contract.md`. | Better Auth adds a large dependency tree and a second schema owner for a single-owner, self-hosted app; the required behaviour (email+password, session cookie, owner lock) is small enough to own and is unit-tested. The API surface is unchanged for the web app. |
| D2 | **Timestamps are epoch ms; every "day" is a MYT calendar day (UTC+8, no DST).** | The spec formula `expectedHarvestAt - leadTimeDays * 86_400_000` is ms arithmetic; all due-date comparisons use MYT midnight so "today" never depends on the server's UTC clock. |
| D3 | **TanStack Form is not used.** Forms are controlled React state validated by the shared zod schemas. | Keeps the initial bundle inside the 200 KB budget; two of the three form screens are small wizards. |
| D4 | **Code-based TanStack Router tree** instead of file-based route generation. | Deterministic build for parallel work; behaviour and URLs are identical. Routes live in `src/router.tsx` and pages in `src/features/*`. |
| D5 | **i18n namespaces split per workstream** (`common`, `dashboard`, `systems`, `batch`, `scan`, `tanam`, `settings`, `auth`), discovered by `import.meta.glob`. | Removes write conflicts between screens while keeping both languages complete. A QA check verifies key parity. |
| D6 | **AI:** `env.AI.run(env.AI_VISION_MODEL, …)`, default `@cf/google/gemma-4-26b-a4b-it` as the spec requires; strict JSON prompt per locale; response validated by `parseAiScanResult`. Local development uses `DEV_MOCK_AI=1` (deterministic, stored as `engine:"mock"`, never enabled in production). Workers AI quota errors map to `429 AI_DAILY_LIMIT_REACHED`; unparseable output is a `503 AI_UNAVAILABLE` and no log row. | Free-tier-only constraint and "never fabricate a diagnosis". |
| D7 | **Web Push is implemented with Web Crypto** (VAPID ES256 JWT + RFC 8291 `aes128gcm` payload encryption) rather than the `web-push` Node package. VAPID keys are generated into KV on first `GET /api/push/vapid-public-key`. | `web-push`'s Node crypto surface is not reliable inside Workers; the crypto is testable in Node and cross-checked against `http_ece`'s decryption in the test suite. |
| D8 | **Offline:** the service worker precaches the shell and uses network-first caching for `/api/dashboard`; log writes (`stage`, `ab-topup`, `notes`, `create batch`) are queued in IndexedDB with a client-generated UUID and replayed on reconnect. The UI shows a `Luar talian` banner and a "saved on this device" toast. | The spec asks that a log is never blocked behind the network; UUID `client_id` makes the replay idempotent. |
| D9 | **Static assets are worker-first:** `assets.run_worker_first: true`, and the Hono app delegates every non-`/api` request to `env.ASSETS.fetch()`. SPA fallback is configured on the assets binding. | One predictable request path for API + SPA in local `wrangler dev` and production. |
| D10 | **Sign-ups close after the first account is created** (`app_config.signups_open = 0`); the owner can reopen them in Tetapan → Akaun. | Safer default for a self-hosted instance published on a `*.workers.dev` URL; the spec calls this the first-user-lock pattern. |
| D11 | **Preset crops are seeded lazily** from `@ponica/shared` presets on crop/dashboard/batch requests (`INSERT OR IGNORE`), not duplicated in SQL seed files. | One source of truth for the values in spec §6.3. |
| D12 | Photos are private: `GET /api/photos/:key{.+}` requires a session and a key prefixed `photos/{userId}/`. R2 has no public URL. | Spec §9. |
| D13 | The web app reads `APP_VERSION` and upstream release info from `GET /api/version`; the update banner is in-flow and never auto-reloads mid-form. | Spec §8.3 + design-system §8.9. |
| D14 | The dashboard's "start nursery" action is a dedicated `POST /api/batches/:id/start-nursery` endpoint in addition to the spec's route list. | Encapsulates the linked-child batch + planned crop in one atomic call, keeps the UI to one tap. |

## 3. Commands

```bash
pnpm install                     # once
pnpm dev                         # web (5173) + worker (8787) in parallel, vite proxies /api
pnpm db:migrate:local            # apply D1 migrations to .wrangler local state
pnpm typecheck                   # all workspaces
pnpm test                        # shared + worker + web unit tests
pnpm build                       # web build into apps/web/dist
pnpm preview                     # build + local wrangler dev serving the built PWA on :8787
pnpm deploy:dry                  # build + wrangler deploy --dry-run (bundle check)
pnpm deploy                      # build + remote D1 migrations + wrangler deploy
pnpm qa                          # design/accessibility/PWA browser audit (headless Chrome)
pnpm qa:e2e                      # end-to-end flow + screenshots
```

Local secrets live in `apps/worker/.dev.vars` (gitignored, see `.dev.vars.example`). The worker
must boot without optional vars: defaults are documented in the file.

## 4. Domain conventions

- `crops.vegetative_days` is days from transplant to first harvest; total grow days =
  germination + seedling + vegetative.
- `next_germinate_at` is stored when the batch is created/updated and **recomputed** only when the
  planned next crop or start date changes. It is advisory data; the task disappears once a child
  batch exists (`childBatchId`).
- AB reminders reschedule from the top-up day (never "now + interval" mid-day).
- Stage transitions are manual and forward-only, except `harvested` which may be set from any active
  stage. Harvesting completes the batch and frees its slots.
- Slots are a count (`slots_used`), not an addressable per-hole assignment: the SlotGrid renders
  occupied slots first, then empty holes. Future versions may add slot positions.
- A user may plan a `next_crop_id` that differs from the current crop; the scheduler uses that
  crop's germination + seedling days.

## 5. Security notes

- Password hashing: PBKDF2-SHA256, per-user 16-byte salt, iteration count stored with the hash and
  configurable; constant-time comparison of derived bytes.
- Session tokens: 32 random bytes, base64url, only the SHA-256 is stored; 30-day expiry; rotated on
  sign-in; deleted on sign-out/account delete.
- All `/api` routes except `/api/auth/*`, `/api/health`, `/api/version` require a session.
- Mutating JSON requests validate content type and compare `Origin` to the request URL when present.
- Login and sign-up are KV rate-limited (10/5 min per IP); AI scans rely on Workers AI's own quota
  and additionally map quota errors to a clear 429.
- Photo keys are namespaced by user id; access checks run before R2 reads.
- No analytics, no third-party requests at runtime (font, icons, everything is bundled). The only
  outbound request is the update check to `api.github.com`, cached 24 h in KV.

## 6. Design and mobile-native baseline

- Tokens from design-system §14 are the only source of colour/radius/shadow/type; QA fails the build
  if a feature CSS file contains a raw hex colour, a gradient outside the hero card, or a
  `backdrop-filter` outside sheet/toast.
- Mobile-native baseline is applied in `styles/base.css` (see frontend contract §3): viewport
  `viewport-fit=cover` + `interactive-widget=resizes-content`, light/dark `theme-color` + JS sync,
  transparent tap highlight, `overscroll-behavior: none`, 16 px touch inputs, `touch-action:
  manipulation`, `user-select` only on controls, `100dvh` app shell, safe-area padding on top bar,
  tab bar, sheet and sticky footers, hover rules behind `(hover: hover) and (pointer: fine)`,
  reduced-motion collapse.
- Real-hardware verification of notch/safe-area, keyboard insets, rubber-banding, tap highlight and
  installed-PWA behaviour is **documented as pending** (no physical device in the build
  environment); automated Chrome audits cover the rest.

## 6b. Native interaction layer (post-QA polish)

The first build already carried the mobile-native baseline (viewport/theme-color, safe areas, 16 px inputs,
`touch-action`, gated hover, `100dvh`, overscroll). A native UI/UX pass added the interaction layer on top:

- **Bottom sheet** (`components/ui/Sheet.tsx`): slides up with the iOS sheet curve, drag-to-dismiss from the
  grabber/head with 1:1 pointer tracking, velocity + distance dismissal, rubber-banded upward drag, quick
  snap-back, backdrop opacity derived from drag progress, background scroll locked while open, and
  `visualViewport` keyboard inset so inputs stay above the iOS keyboard. Public API and focus/Escape/aria
  behaviour unchanged. Hand-rolled (no Vaul dependency) because Ponica uses a single-detent sheet and a
  composer-friendly bundle; the drag zones are limited to the handle/header so content scrolling can never
  dismiss a sheet.
- **Route transitions & scroll behaviour**: new screens start at the top, and content enters with a 180 ms
  fade + 4 px rise. Re-tapping the active tab scrolls that screen back to the top (platform gesture).
- **Top-bar scroll edge effect**: elevation appears only when content is scrolled beneath it.
- **Photo viewing**: R2 photos open in an in-app ink lightbox (Escape, backdrop tap, focus restore,
  pinch-zoom allowed) instead of a new browser tab.
- **Keyboard hints**: `enterKeyHint` on auth fields, `inputMode`/`autocomplete` already on numeric and
  identity fields; no `maximum-scale`.
- **PWA chrome**: dark mode also flips the iOS standalone `apple-mobile-web-app-status-bar-style` meta from
  `default` to `black`, so installed status-bar glyphs stay legible in both themes.
- **Haptics**: Android `navigator.vibrate` ticks on toast success/error only, fired on the same tick as the
  visual toast; a no-op everywhere else. (iOS Safari does not expose the Vibration API.)
- **Reduced motion (decided during the native pass)**: under `prefers-reduced-motion: reduce` all spatial
  motion is removed (no sheet slide, page rise or press scale) but a short opacity cross-fade (≤200 ms) is
  kept so a state change is still perceivable. This intentionally refines the original "everything collapses"
  line: the design-system §5/§10 and frontend-contract §3 now state the opacity-only exception and the QA
  harness asserts it (no transform animation, animation ≤200 ms, transitions ≤20 ms under reduce).

Verification: web unit tests + build + a headless-Chrome interaction script (drag thresholds, Escape,
backdrop, focus restore, scroll reset, lightbox, top-bar elevation, dark status-bar meta), then the full QA
matrix/e2e regression. Hardware-pending items are unchanged and listed in §8.

## 7. Testing strategy

- `@ponica/shared`: scheduler math, task/zero-gap derivation, preset table against spec §6.3,
  AI JSON parsing, version comparison, schemas (vitest).
- `@ponica/worker`: auth hashing/session helpers, VAPID JWT + RFC 8291 encryption cross-checked with
  `http_ece` decryption, reminder builder, AI error mapping (vitest).
- `@ponica/web`: i18n key parity + formatting helpers (vitest), browser audits via puppeteer-core
  against a real local `wrangler dev` instance (console errors, failed requests, horizontal
  overflow, 44 px targets, viewport meta, service worker registration, screenshots light/dark at
  390×844 and 1440×900).
- QA state matrix and flow proofs are listed in design-system §12 and implemented in `scripts/qa/`.

## 8. Known limits / open questions carried forward

1. **No physical-device test.** Safe areas, keyboard insets, installed-PWA status bar, rubber-band
   scroll and date pickers were verified only in emulated Chrome; iOS Safari + a mid-range Android
   device are still required before calling v1 finished.
2. Brand assets are generated from one SVG (`scripts/generate-icons.mjs`); no placeholder glyph.
3. AI confidence is deliberately not shown; only health, issues, action and a suggestion footnote.
4. Yields, pH/EC/PPM logging and IoT sensors remain out of scope for v1.
5. `picomatch`-style upload validation trusts the declared MIME type plus a magic-byte sniff; HEIC
   is rejected with a clear message (phones convert to JPEG for the file input in practice).
6. The upstream deploy workflow assumes Cloudflare Workers Builds is connected to the fork
   (`pnpm deploy`). The one-click Deploy to Cloudflare button needs the real repo URL and real D1/KV
   ids — `wrangler.jsonc` ships placeholders and the setup guide explains the three values to
   replace.
