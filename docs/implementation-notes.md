# Ponica implementation notes (as built)

Companion to [`technical-spec.md`](technical-spec.md) (product + stack) and
[`design-system.md`](design-system.md) (visual contract). This file records the decisions taken
while the code was written, so the next engineer does not have to reverse-engineer them. Where the
proposed docs and the code disagree, **this file wins until the proposed docs are updated**.

## 1. Stack as built

- **Monorepo:** pnpm workspaces → `@ponica/shared`, `@ponica/web`, `@ponica/worker`.
- **Web:** Vite 8 + React 19 + TypeScript strict, TanStack Router (code-based route tree) +
  TanStack Query, i18next/react-i18next, own CSS (shared tokens + base + `system.css` +
  the shell-scroll adaptation block + `ui`/`sheet`/product/feature CSS), Workbox `injectManifest` service
  worker via `vite-plugin-pwa`, self-hosted Plus Jakarta Sans variable font, Lucide icon adapter.
- **Worker:** Hono 5 on a single Cloudflare Worker. D1 (Drizzle ORM for queries, hand-written SQL
  migrations) for domain data, sessions, invite tokens, D1 `rate_limits` and the `audit_events`
  security trail; R2 for photos; KV for VAPID keys + version cache; Workers AI for the photo scan;
  Cron Trigger for reminders; Workers Static Assets for the PWA.
- **Shared:** domain types, zod schemas, zero-gap scheduler math, crop/method presets, task
  derivation, AI prompt/JSON parsing, version comparison, id helpers. No runtime dependencies
  beyond `zod`.

## 2. Decisions and deviations from the proposed spec

| # | Decision | Why |
|---|---|---|
| D1 | **Session auth implemented in the Worker, not Better Auth.** `users` + `sessions` tables, PBKDF2-SHA256 password hashes (iteration count from `PASSWORD_ITERATIONS`, default **100 000**, which is the Workers Web Crypto PBKDF2 maximum; minimum 10 000 for local/QA; minimum password length 12), SHA-256 session-token hashes in D1, HttpOnly `__Host-ponica_session` cookie over HTTPS (plain `ponica_session` only for local HTTP), D1 atomic `rate_limits` buckets (per-IP+e-mail plus a per-IP aggregate for login-class endpoints), and an `audit_events` security trail. Invite-only first password claims require a single-use invite token. The `/api/auth/*` surface is documented in `api-contract.md`. | Better Auth adds a large dependency tree and a second schema owner for a self-hosted app; the required behaviour (invite-only owner + household members, session cookie, password setup) is small enough to own and is unit-tested. |
| D2 | **Timestamps are epoch ms; every "day" is a MYT calendar day (UTC+8, no DST).** | The spec formula `expectedHarvestAt - leadTimeDays * 86_400_000` is ms arithmetic; all due-date comparisons use MYT midnight so "today" never depends on the server's UTC clock. |
| D3 | **TanStack Form is not used.** Forms are controlled React state validated by the shared zod schemas. | Keeps the initial bundle inside the 200 KB budget; two of the three form screens are small wizards. |
| D4 | **Code-based TanStack Router tree** instead of file-based route generation. | Deterministic build for parallel work; behaviour and URLs are identical. Routes live in `src/router.tsx` and pages in `src/features/*`. |
| D5 | **i18n namespaces split per workstream** (`common`, `dashboard`, `systems`, `batch`, `scan`, `tanam`, `settings`, `auth`), discovered by `import.meta.glob`. | Removes write conflicts between screens while keeping both languages complete. A QA check verifies key parity. |
| D6 | **AI:** `env.AI.run(env.AI_VISION_MODEL, …)`, default `@cf/google/gemma-4-26b-a4b-it` as the spec requires; strict JSON prompt per locale; response validated by `parseAiScanResult`. Local development uses `DEV_MOCK_AI=1` (deterministic, stored as `engine:"mock"`, never enabled in production). Workers AI quota errors map to `429 AI_DAILY_LIMIT_REACHED`; unparseable output is a `503 AI_UNAVAILABLE` and no log row. | Free-tier-only constraint and "never fabricate a diagnosis". |
| D7 | **Web Push is implemented with Web Crypto** (VAPID ES256 JWT + RFC 8291 `aes128gcm` payload encryption) rather than the `web-push` Node package. VAPID keys are generated into KV on first `GET /api/push/vapid-public-key`. | `web-push`'s Node crypto surface is not reliable inside Workers; the crypto is testable in Node and cross-checked against `http_ece`'s decryption in the test suite. |
| D8 | **Offline:** the service worker precaches the shell and uses network-first caching for `/api/dashboard`; log writes (`stage`, `ab-topup`, `notes`, `create batch`) are queued in IndexedDB with a client-generated UUID and replayed on reconnect. The UI shows a `Luar talian` banner and a "saved on this device" toast. | The spec asks that a log is never blocked behind the network; UUID `client_id` makes the replay idempotent. |
| D9 | **Static assets are worker-first:** `assets.run_worker_first: true`, and the Hono app delegates every non-`/api` request to `env.ASSETS.fetch()`. SPA fallback is configured on the assets binding. | One predictable request path for API + SPA in local `wrangler dev` and production. |
| D10 | **Invite-only household accounts (final model).** There is no public registration: only a fresh instance (0 users) can create an account, and it becomes the owner. The owner provisions members from Tetapan → Pengguna (`POST /api/users`); invited accounts are stored with `password_hash = ''` and status `invited`, cannot sign in, and complete first-login setup through `POST /api/auth/identify` → `POST /api/auth/set-password`. Household data is shared: `users.household_id` = owner id, middleware resolves `dataUserId` (owner id) for all domain queries, while settings/push stay per account. Invitations are conveyed out-of-band — there is no e-mail delivery. `app_config.signups_open` is deprecated (ignored). | Matches the product's self-hosted, family/household use: no strangers can register, but a co-gardener can be added without a public signup flow, and everyone logs the same garden. The first-user-only rule is stricter than the earlier "owner can reopen signups" toggle, which the product owner removed. |
| D11 | **Preset crops are seeded lazily** from `@ponica/shared` presets on crop/dashboard/batch requests (`INSERT OR IGNORE`), not duplicated in SQL seed files. | One source of truth for the values in spec §6.3. |
| D12 | Photos are private: `GET /api/photos/:key{.+}` requires a session and a key prefixed `photos/{userId}/`. R2 has no public URL. | Spec §9. |
| D13 | The web app reads `APP_VERSION` and upstream release info from `GET /api/version`; the update banner is in-flow and never auto-reloads mid-form. | Spec §8.3 + design-system §8.9. |
| D14 | The dashboard's "start nursery" action is a dedicated `POST /api/batches/:id/start-nursery` endpoint in addition to the spec's route list. | Encapsulates the linked-child batch + planned crop in one atomic call, keeps the UI to one tap. |
| D17 | **Logs are deletable, but deletion is log-only.** `DELETE /api/batches/:id/logs/:logId` removes one ledger row scoped by household owner + batch + log id and purges its R2 photo (best-effort). It never rewrites the batch's stage, dates or AB schedule, because deriving past state from a single ledger entry would invent history; the UI says this in the confirm sheet. Any household member may delete, like every other garden write. | A typo or misleading entry must be removable without destroying or falsifying the batch record; the alternative (full edit history) is far more scope than a hobby log needs. |
| D18 | **Cloudflare resource ids are not committed; a fresh deploy auto-provisions.** `apps/worker/wrangler.jsonc` declares D1/KV/R2 bindings without account ids, so Wrangler's automatic provisioning (≥ 4.45) creates and links the resources on the first deploy — the Git/Workers Builds path behaves like the Deploy to Cloudflare button. `scripts/deploy-ci.mjs` (used by `pnpm deploy`, `deploy:ci`, the GitHub workflow and Workers Builds) applies migrations first on an existing installation; when the migration cannot find a database and the config has no explicit ids, it runs one deploy to provision, then applies migrations. Explicit ids are still supported for reusing existing resources. | Keeps the template free of account-specific placeholders while making continuous deployment one-click; manual ids remain the escape hatch when a build token cannot provision. |
| D16 | **Interactive motion is a spring system, not fixed-duration CSS.** `lib/motion.ts` implements Apple's `{damping, response}` springs (sheet `0.8/0.3`, controls `0.92/0.28`, default `1/0.35`), momentum projection and rubber-banding; every gesture starts from the live presentation value, hands release velocity into the settle, and can be re-grabbed mid-animation. Sheet, photo viewer, edge-swipe back, toast and the three controls use it; directional push/pop route transitions and the translucent sheet material complete the pass. No animation dependency was added. | Apple's fluid-interface standard: springs are interruptible and velocity-aware where CSS transitions are not; the alternatives (Motion/Framer) would add JS weight against the bundle budget and a second motion contract. Reduced motion/transparency keep their contract. |
| D15 | **The UI uses one shared design-system contract.** `tokens.css` is the single token file (deep-navy + jade, neutral OKLCH dark, Plus Jakarta Sans), `base.css` is the shared base + a Ponica-native element layer, and `system.css` is the shared stylesheet followed by one clearly-marked shell-scroll adaptation block. Screens follow the pattern mapped in design-system §8; product content, copy and flows stay Ponica's. During the staged adoption a temporary legacy-token alias block in `tokens.css` kept not-yet-migrated CSS compiling; it was removed when the adoption completed. | One visual language and one component contract remove per-screen design drift and make the QA checks (tokens, classes, AA bar) reusable, while Ponica keeps its own product and data. |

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

- Password hashing: PBKDF2-SHA256, per-user 16-byte salt, 32-byte derived key, iteration count stored
  with the hash; configurable through `PASSWORD_ITERATIONS` (default **100 000**, also the Workers
  Web Crypto PBKDF2 maximum; clamped to **10 000–100 000** — larger values throw at runtime);
  constant-time comparison of derived bytes; minimum password length **12**.
- Session tokens: 32 random bytes, base64url, only the SHA-256 is stored; 30-day expiry; rotated on
  sign-in; deleted on sign-out/account delete. Over HTTPS the cookie is `__Host-ponica_session`
  (`Secure`, HttpOnly, SameSite=Lax, Path=/, no Domain); plain-HTTP local dev uses the unprefixed name.
  Sign-out clears both names.
- All `/api` routes except the public auth/session/version/health reads require a session.
- Mutating JSON requests validate content type and compare `Origin` to the request URL when present.
- **D1 rate limits:** `identify`, `set-password` and `sign-in` count one atomic `UPSERT … RETURNING`
  row per bucket (per-IP+e-mail, 10/5 min) plus an aggregate per-IP bucket (60/5 min); `/api/push/test`
  is 5/min and AI scans 30/5 min. The old KV read-modify-write counter lost updates under concurrency
  and was removed.
- **Invite tokens:** owner provisioning returns a 32-byte token once; only its SHA-256 hash and a
  7-day expiry are stored. `set-password` consumes it with one conditional `UPDATE`, so a claim is
  single-use even under concurrency; invalid/expired/replayed claims share a generic `404`.
- **Audit trail:** `audit_events` records auth/membership/account events (best effort — an audit write
  failure never fails the request). It never stores passwords, tokens, session ids or e-mail bodies.
- **Security headers:** every `/api/*` JSON response sets `nosniff`, `Referrer-Policy: no-referrer`,
  `X-Frame-Options: DENY` + `CSP: default-src 'none'; frame-ancestors 'none'`, `Cache-Control: no-store`
  and HSTS on HTTPS; the photo proxy sets its own content-type/cache/ETag headers. The built web app
  ships a static `_headers` policy for the assets.
- **Outbound egress:** the GitHub release check (`api.github.com`, cached 24 h in KV), Web Push
  deliveries to the allowlisted official push services, and Workers AI inference through the platform
  binding. Web Push is a second outbound path — the earlier "only outbound request is the update
  check" statement was incomplete. No analytics, telemetry or third-party requests (fonts, icons and
  everything else are bundled).
- Photo keys are namespaced by household id; access checks run before R2 reads, and system/account
  deletion purges R2 objects in bounded batches (R2 `list` pages of 1 000, deletes of 100 keys; a
  failed purge is logged, never surfaced as an API error).
- **Known gap:** the photo proxy streams a raw R2 `Response` with its own content-type/cache/ETag
  headers. Hono does not merge headers set by earlier middleware into a raw `Response`, so
  `/api/photos/*` does not carry the baseline security headers (`nosniff`, frame-deny, HSTS) today and
  its `private, max-age=31536000, immutable` cache directive wins as intended. Worth fixing in the
  photo route on the next pass; the JSON API is unaffected.

## 6. Design and mobile-native baseline

- The token roles from design-system §14 are the only source of
  colour/radius/type: `styles/tokens.css` is the single token file (no aliases) plus the flat-surface
  amendment below (the `--shadow-*` roles were retired on 6 December 2026),
  `styles/system.css` is the shared stylesheet verbatim — two retired-token value fixes in the file viewer and
  every hover rule capability-gated — plus the marked shell-scroll block, and CSS the shared stylesheet does not own
  (`components/ui/ui.css` + `sheet.css`, `components/product/product.css`, feature CSS) uses the same
  tokens. QA fails the build if a feature CSS file contains a raw hex colour, a gradient outside the
  hero/token layer, any `box-shadow` (flat rule), a non-1 px border width, or a `backdrop-filter` outside the
  sanctioned sheet/tab-bar/file viewer surfaces.
- Mobile-native baseline is applied in `styles/base.css` (the shared base + the marked "Ponica native layer";
  see frontend contract §3): viewport `viewport-fit=cover` + `interactive-widget=resizes-content`, light/dark
  `theme-color` synced from the explicit `THEME_COLORS` map in `lib/theme.tsx` (`#f4f6f8` / `#0a0a0a`, also
  pinned by the pre-paint background in `index.html`), transparent tap highlight, `overscroll-behavior:
  none`, 16 px fields on every device (`--text-field` is the iOS no-zoom floor itself, read by bare controls
  and the `.input`/`.select`/`.textarea` classes — no pointer/media override), `touch-action: manipulation`, `user-select` only
  on controls, `100dvh`, safe-area padding on the top bar, tab bar, sheet and sticky footers, hover rules
  behind `(hover: hover) and (pointer: fine)`, reduced-motion collapse.
- The shell keeps the shared visual composition but scrolls the internal `.page-wrap` region instead of the
  document (system.css "Ponica shell adaptation" block): `.app` internal-scroll flex/grid layout, sticky
  `.sticky-foot` parked above the tab bar on phones, `.shell-notices` for the two `.note` banners, control
  router anchors without the prose hover underline, and `/masuk` on the bare `.auth-root` shell with no
  sidebar or bars. Real-hardware verification of notch/safe-area, keyboard insets, rubber-banding, tap
  highlight and installed-PWA behaviour is **documented as pending** (no physical device in the build
  environment); automated Chrome audits cover the rest.

## 6b. Native interaction layer (post-QA polish)

The first build already carried the mobile-native baseline (viewport/theme-color, safe areas, 16 px inputs,
`touch-action`, gated hover, `100dvh`, overscroll). A native UI/UX pass added the interaction layer on top:

- **Bottom sheet** (`components/ui/Sheet.tsx`): spring entrance/snap-back/exit from the live presentation
  value (`damping 0.8 / response 0.3`), drag-to-dismiss from the grabber/head with 1:1 pointer tracking,
  release velocity handed into the settling spring, dismiss decided by distance or momentum projection,
  rubber-banded upward drag, a single threshold haptic, backdrop opacity linked to the panel's spring,
  background scroll locked while open, and `visualViewport` keyboard inset so inputs stay above the iOS
  keyboard. A closing sheet can be grabbed again mid-exit (the exit spring is stopped from its live value;
  `onClose` only fires when the exit actually completes). Mobile is a translucent material with opaque
  reduced-transparency/contrast fallbacks. Public API, focus/Escape/aria behaviour unchanged. Hand-rolled
  (no Vaul dependency); only the handle/header are drag zones so content scrolling can never dismiss it.
- **Route transitions & scroll behaviour**: new screens start at the top; route depth picks a directional
  enter (push from +18 px, pop from −14 px, tab switch cross-fade) owned by `components/shell/nav-motion.css`.
  Pushed screens add an interactive edge-swipe back (`components/shell/useEdgeSwipeBack.ts`): 24 px edge
  zone, 10 px direction lock, 1:1 tracking with rubber-band and destination reveal, projected commit, spring
  settle, click-guard and full cleanup — the same back target as the top-bar control. Re-tapping the active
  tab scrolls that screen back to the top (platform gesture).
- **Top-bar scroll edge effect**: elevation appears only when content is scrolled beneath it; pushed
  screens (system detail, batch detail, scan, add batch) show the shared back control in the top bar instead
  of the brand, with the inline title fading in once the page title scrolls away.
- **Shell notices + quick-add**: the update and offline banners are compact `.note` notices inside
  `.shell-notices` (text-link action + icon-button dismiss, never blocking the page); the `+ Rekod` sheet
  is a shared `.row` list of quick actions (*Batch baharu*, *Top-up AB*, *Imbas AI*, *Nota*) followed by
  the same `.field`/`.input` contract for the inline amount/note forms.
- **Photo viewing**: R2 photos open in an in-app media viewer instead of a new browser tab: the photo
  materialises from the tapped thumbnail's rect (four springs), can be dragged down 1:1 with a
  momentum/projection decision and a threshold haptic, and reverses to the thumbnail before closing.
  Escape, backdrop tap, close button, focus restore, scroll lock and platform pinch are preserved; reduced
  motion becomes an opacity-only fade with drag disabled.
- **Keyboard hints**: `enterKeyHint` on auth fields, `inputMode`/`autocomplete` already on numeric and
  identity fields; no `maximum-scale`.
- **PWA chrome**: `theme-color` for both metas is synced from an explicit `THEME_COLORS` map in
  `lib/theme.tsx` (light `#f4f6f8`, dark `#0a0a0a`), matching the pre-paint background pinned in
  `index.html`; dark mode also flips the iOS standalone `apple-mobile-web-app-status-bar-style` meta from
  `default` to `black`, so installed status-bar glyphs stay legible in both themes.
- **Icon system**: one adapter (`src/components/ui/icons.tsx`) wraps **Lucide** (`lucide-react`, the
  same icon family as the rest of the app) and keeps the app-wide glyph language (`aria-hidden` always,
  `currentColor`, shared stroke conventions). Feature icon modules re-export through it, so the whole UI
  (shell, screens, toasts) shares one icon language; swapping the library is a one-file change. Brand
  mark, crop glyphs and hydroponic method glyphs remain hand-drawn identity assets.
- **Auth screen**: follows the shared Login design — one centred `.auth-card.card` on the
  canvas inside the bare `.auth-root` shell, brand mark + wordmark row with the BM/EN segmented control,
  `.field`/`.input` form contract, 44 px `.icon-btn.auth-reveal` password reveal, one primary CTA and a
  shield privacy footnote. First run (0 users) is the owner-registration card (e-mail + password + confirm
  + three first-run steps). Once accounts exist it is an identify flow: e-mail → password, or
  create-password for an owner-provisioned member; there is no registration affordance. Ponica keeps the
  flow and copy; the visual layer is shared (see §6d).
- **Sign-out is a full navigation**: after clearing the session the shell replaces to `/masuk` with a full
  page load, so no still-mounted query can refetch with the dead cookie (console-clean boot, in-memory data
  dropped). Account deletion re-applies the accurate anonymous session before the route guard runs.
- **Haptics**: Android `navigator.vibrate` ticks where they earn their place and on the causal frame —
  `hapticSuccess`/`hapticError` on commit/failure, `hapticSelection` on tab/segment/switch changes,
  `hapticImpact` when a sheet/photo dismiss threshold is crossed and on camera capture. A no-op everywhere
  else. (iOS Safari does not expose the Vibration API.)
- **Reduced motion (decided during the native pass, extended by the motion pass)**: under
  `prefers-reduced-motion: reduce` all spatial motion is removed — springs jump to their target, sheet and
  photo drags are disabled, route pushes/pops collapse to an opacity-only fade (≤200 ms), press scale is
  dropped — but a short cross-fade is kept so a state change is still perceivable. `prefers-reduced-transparency`
  makes materials opaque, `prefers-contrast: more` strengthens borders/text. The design-system §5/§16 and
  frontend-contract §3 state this contract and the QA harness asserts it.

Verification: web unit tests + build + `scripts/design/apple-motion-check.mjs` (real touch input through CDP:
sheet 1:1/snap-back/momentum dismiss/re-grab, edge-swipe back commit+cancel, push/pop/tab transitions, toast
swipe, segmented thumb, switch transform, photo viewer materialise+dismiss, capture flash, top-bar scroll
edge, reduced motion/transparency, 320 px + console hygiene — 24/24) and the full QA matrix/e2e regression.
Hardware-pending items are listed in §8.

## 6c. Household accounts and data scoping

Ponica is a single-household self-hosted app, so accounts and data are separate concerns:

- **Accounts** (`users`, `sessions`, `user_settings`, `push_subscriptions`) belong to the person:
  language, theme and notification preferences are per account.
- **Garden data** (`hydro_systems`, `crops` custom rows, `batches`, `batch_logs`, R2 photo keys) belongs
  to the **household**, identified by the owner's user id. `users.household_id` points members at that
  owner; middleware resolves `dataUserId` for every domain request, so the owner and members read and
  write the same systems/batches/logs, and members can open household photos.
- **Provisioning:** first-run owner registration only; afterwards the owner adds members by e-mail
  and receives a single-use **invite token** exactly once (`POST /api/users`). Members are `invited`
  (`password_hash = ''`) until they claim the account with that token via
  `POST /api/auth/set-password`. The token is stored only as a SHA-256 hash with a 7-day expiry, so a
  provisioned e-mail address alone can no longer claim an account. The `identify` endpoint is
  status-only (`password_required` / `setup_required` or 404) and rate-limited.
- **Removal/deletion:** removing a member (JSON `{confirm:"DELETE"}`) deletes their account-scoped
  rows only; a member deleting their account only removes their membership, while the owner can delete
  the household only after removing members (sole-owner deletion cascades and purges R2 photos).
- **Reminders** are computed once per household batch and fanned out to every active member's devices,
  each with their own preferences and locale.

## 6d. Design-system adoption (6 December 2026)

**Flat-surface amendment (6 December 2026).** The owner removed elevation shadows and standardised every
component border on the 1 px hairline. All `box-shadow` declarations were deleted (cards, buttons, sheets,
toasts, tab bar, FAB ring, sticky footer, photo viewer, product instruments) and the `--shadow-*` token roles
were removed from `tokens.css`; elevation is now the 1 px `.card`/`.sheet` border plus the surface ladder and
the scrim. Wrapper focus rings that used to be box-shadow glows (`.search:focus-within`,
`.input-group:focus-within`) are now real `outline: 2px solid var(--focus)` rings, so keyboard focus stays
visible; every border width is 1 px (0 means none). The design-QA static audit enforces both rules.

Decision D15: the UI now follows one shared design-system contract; the old Ponica
green palette, previous typeface and older component contract are retired. The adoption is **complete**.

- **Token layer:** `styles/tokens.css` is the token file (358 lines, no alias block) —
  paper/ink/jade roles, neutral OKLCH dark ladder (dark `--canvas` authored as `#0a0a0a` then
  `oklch(14.5% 0 none)`), Plus Jakarta Sans, radius/space/motion/layout roles, brand-mark tokens,
  reduced-transparency/contrast and iOS field overrides. The temporary legacy-name aliases used during the
  staged adoption were deleted when the contract was adopted.
- **Base layer:** `styles/base.css` is the shared base plus a clearly-marked **"Ponica native
  layer"** (`#root` viewport height/isolation, `[hidden]`, `img { object-fit: cover }`, control
  `user-select`/`touch-callout`/`touch-action`, and the coarse-pointer block that raises `--text-field` to
  16 px and sets 16 px on `input, textarea, select, .input, .select, .textarea`).
- **System layer:** `styles/system.css` is the shared stylesheet verbatim with two retired-token value fixes
  in the file viewer (backdrop `var(--ink-surface)`, preview canvas `var(--surface)`) and **every hover rule
  capability-gated** behind `(hover: hover) and (pointer: fine)`, followed by the clearly-marked "Ponica
  shell adaptation — scrolling mechanics only" block: `.app` internal-scroll flex/grid layout, `.app-main`,
  the internal `.page-wrap` scroller, suppressed `#main` focus ring, `.page-wrap.is-auth`, the bare
  `.auth-root`, `.shell-notices`, `:has(.sticky-foot)` clearance + sticky footer (parked above the tab bar
  on phones, flush on desktop), `.topbar.is-elevated`, route-enter keyframes, control-shaped anchor links
  without the prose underline (hover-gated too), quick-add rows,
  reduced-transparency opaque tab bar and `.sheet-grab`.
- **Shell:** the SiteNav/TopBar/TabBar composition and classes (`components/shell/*`). Sidebar = brand
  wordmark + amber dot + the bilingual `nav.brandSub` subtitle, Rekod CTA, nav items, today instrument card,
  privacy line. Top bar shows the pushed-route back control (system detail, batch detail, scan, add batch)
  via `backTargetFor()`, otherwise brand + inline title with `.is-condensed`/`.is-elevated`. Tab bar = four
  tabs + raised add. The quick-add sheet uses `.row` list markup; the update/offline banners are
  compact `.note` notices in `.shell-notices`. `/masuk` renders the bare `.auth-root` shell.
- **Primitives:** `components/ui/**` emit the shared class contract (`.btn`, `.card`, `.row`, `.badge`,
  `.note`, `.field`, `.sheet`, …). Badge/Note legacy `leaf` maps internally to the jade family, Chip renders
  the `.filter` contract, Row carries a complete `.icon-tile tone-*`, Progress uses
  `.progress` + `.progress-fill` (`--value`) + `.progress-caption`, Stat hint is `.stat-sub`. Primitives the
  shared stylesheet does not define live in `ui.css`; the sheet chrome (including the
  `body:has(.sheet-backdrop) .page-wrap` scroll lock) lives in `sheet.css`. Icons are Lucide with all old export names kept.
- **Product components:** `components/product/` + `product.css` with `tone.ts` mapping Ponica identity tones
  to the seven identity families (`leaf→cyan, water→blue, sun→amber, clay→rose, sky→slate, plum→violet,
  slate→slate`); jade stays reserved for action/progress/selection.
- **Screens:** each screen follows the pattern mapped in design-system §8 (Hari Ini → Ringkasan
  cockpit, Masuk → Login, Sistem → Folder list/detail, Tanam → Folder list, Batch detail → Folder detail,
  Tambah batch → add form, Imbas AI → scanner, Tetapan → Tetapan) while keeping Ponica's content, copy,
  flows and signature instruments.
- **Theme + PWA chrome:** `lib/theme.tsx` syncs both `theme-color` metas from an explicit `THEME_COLORS` map
  (light `#f4f6f8`, dark `#0a0a0a`); `index.html` pins the pre-paint background and the apple/PWA meta; the
  manifest keeps the brand install identity (`theme_color` `#1d5a43`, `background_color` `#f7f4ea`).
- **i18n:** one bilingual key pair was added during the design-system adoption — `common.nav.brandSub` ("Jurnal hidroponik" /
  "Hydroponic log") for the sidebar brand subtitle; nothing else changed.
- **Removed dependencies:** the previous font-source package (Plus Jakarta Sans is self-hosted in
  `src/assets/fonts` and loaded by `@font-face`) and the previous icon package (replaced by `lucide-react`
  through the one adapter).
- **Evidence:** the final `pnpm qa` / `pnpm qa:e2e` runs regenerate [`qa-report.md`](qa-report.md) and the
  install screenshots against the current tree; no measurement numbers are hand-written.

## 6e. Apple motion pass (6 December 2026)

A later pass reworked the interaction layer against Apple's fluid-interface standard (WWDC 2018 "Designing
Fluid Interfaces"), keeping the visual system identical. Decision record: D16.

- **Foundation:** `apps/web/src/lib/motion.ts` — semi-implicit, substepped spring integrator in `{damping,
  response}` terms; `projectMomentum` (Apple's `0.998` exponential form), `rubberband`,
  `velocityOver`/`pushSample`, `prefersReducedMotion`, `clamp`, `isHorizontal`. One engine is shared by the
  sheet, photo viewer, edge-swipe back, toast and the segmented/switch/disclosure controls; the API takes
  `from`/`to`/`velocity` so interruption is the normal path, not a special case.
- **Sheet + Quick Add:** spring gesture life-cycle with re-grab during exit; dismiss via distance, projected
  position or flick velocity; scrim linked to panel progress; one threshold haptic; translucent material
  (90% surface + 24 px blur + brighter hairline) with opaque reduced-transparency/contrast fallbacks.
- **Photo viewer:** materialises from the thumbnail rect (four coordinated springs), drag-to-dismiss with
  velocity handoff, reverse-to-origin close before unmount, platform pinch retained, reduced-motion fade.
- **Navigation:** depth-aware push/pop/tab enter animations in `nav-motion.css`; interactive edge-swipe back
  on pushed routes (edge zone, direction lock, 1:1 + rubber-band, destination reveal, projection commit,
  click guard, haptics, full cleanup). Top-bar scroll-edge gradient added without changing the opaque bar's
  Safari status-tint behaviour.
- **Controls + feedback:** segmented sliding thumb (measured, ResizeObserver), switch thumb transform,
  spring disclosure height, toast enter/exit + swipe dismissal + timer pause; `hapticSelection` /
  `hapticImpact` added; caption tracking + optical sizing + `text-wrap: pretty`; camera capture flash.
- **Verification:** `scripts/design/apple-motion-check.mjs` (24/24, real CDP touch) plus the QA audit/e2e
  suite; bundle unchanged (no dependency; deploy dry-run gzip unchanged). **Hardware-pending:** iOS Safari
  browser tabs may preempt an edge-swipe with their own back gesture (standalone PWA should own it); real
  spring feel/haptics need a physical-device pass.

## 6f. Security hardening pass (6 December 2026)

A supply-chain and abuse-hardening pass after the motion work. The shared contract
(`0003_security_hardening.sql`, Drizzle schema, shared zod schemas/types) landed first; this section
records the behaviour that the docs, CI and operator guide now assume.

- **Invite-token claim:** `POST /api/users` returns a 32-byte single-use token once
  (`CreateUserResponse.inviteToken` / `inviteExpiresAt`); only its SHA-256 hash and a 7-day expiry are
  stored. `POST /api/auth/set-password` requires it and claims the account with one conditional
  `UPDATE … WHERE password_hash = '' AND invite_token_hash = ?`; wrong/expired/replayed claims share a
  generic 404, a lost concurrency race is 409. `identify` is status-only (the display-name field was
  removed). First-run owner sign-up is one conditional `INSERT … SELECT … WHERE NOT EXISTS`.
- **D1 rate limiting:** the KV get/modify/put counter was replaced by the `rate_limits` table — one
  atomic `UPSERT … RETURNING` per bucket. Login-class endpoints count a per-IP+e-mail bucket plus a
  per-IP aggregate; `/api/push/test` and AI scans are bounded as well.
- **Audit trail:** best-effort `audit_events` rows for auth/membership/account events (see
  `api-contract.md`); never contains secrets.
- **Passwords/sessions:** PBKDF2 iterations 100 000 by default and capped at 100 000 (the Workers
  Web Crypto limit; minimum 10 000 for local/QA), minimum password length 12, `__Host-ponica_session`
  cookie over HTTPS, and the unused `SESSION_SECRET` variable was removed from the Worker env and
  `.dev.vars.example`. Production keeps the 100 000 default.
- **Headers:** API responses carry nosniff / no-referrer / frame-deny / CSP frame-ancestors /
  `Cache-Control: no-store` (photo proxy overrides) / HSTS on HTTPS; the built PWA ships a static
  `_headers` policy.
- **Push hardening:** endpoint allowlist for the official HTTPS push services, 10-subscription cap
  per account, cross-account rebind guard (409), subscription writes limited to 20/hour, test pushes to
  5/min, re-validation before each send, `redirect: "manual"` (3xx = failure; the Workers runtime
  rejects `redirect: "error"` without the `fetch_redirect_error` flag) and a 5 s abort timeout. Cron fan-out has
  a per-run budget of 40 sends in deterministic order; the run result is
  `{reminders, sent, pruned, skipped, truncated}` and the daily log line carries it.
- **Cron housekeeping:** every run (even a failed fan-out) purges `rate_limits` rows whose window
  ended more than an hour ago and `audit_events` rows older than 90 days; both are best-effort and
  logged.
- **R2 lifecycle:** AI scans write R2 only after parseable inference and delete the object again if the
  log insert fails; system/account deletion purges R2 objects in bounded batches (list pages of 1 000,
  delete chunks of 100). Batches get a partial unique index on `parent_batch_id` (one successor per
  parent), capacity inserts are one conditional `INSERT … SELECT` statement, and D1 `IN (…)` queries
  are chunked at ≤ 90 bound parameters.
- **CI:** `.github/workflows/update.yml` passes the upstream tag/ref through `env:` only (no
  interpolation into `run:`), validates it with `git check-ref-format`, uses least-privilege
  permissions and pins every action to a full commit SHA; `.github/workflows/deploy.yml` adds a
  `pnpm typecheck` + `pnpm test` gate before migrating/deploying and scopes Cloudflare secrets to the
  wrangler steps only.

## 6g. Deleting a log (6 December 2026)

The batch ledger became deletable per entry (D17). The API deletes with one scoped statement
(`id + batch_id + user_id`), purges the AI-scan photo key from R2 afterwards (best-effort, logged on
failure), and returns `204`; unknown ids in that batch/household are `404`. The client uses
`useDeleteLog(batchId)`, which invalidates the batch, logs, batches list and dashboard, and toasts
`batch:log.deleted`. The row groups the photo thumbnail and a quiet 44 px trash action in a top-aligned trailing cluster (the AI health badge sits with the title); tapping the action opens the
standard spring `Sheet` with a summary of the entry and a danger confirm (`log-delete-sheet` /
`log-delete-confirm` / `log-delete-cancel`), so destructive confirmation keeps focus trap, Escape and
reduced-motion behaviour and never nests a modal. Offline deletes are not queued — they fail with the
normal network error rather than pretending to succeed.

## 6h. Automatic resource provisioning (7 December 2026)

The deploy path no longer requires copying D1/KV/R2 ids into the repo. `wrangler.jsonc` declares the
three bindings without ids; Wrangler (≥ 4.45) provisions and links them on the first deploy, exactly
like the Deploy to Cloudflare button. The shared `scripts/deploy-ci.mjs` keeps the ordering safe:
migrations first on an established instance, and on a fresh account one deploy to provision, then
migrations, then the Worker is already live. `pnpm deploy`, `pnpm run deploy:ci`, the GitHub Actions
workflow and Workers Builds all call the same script. Explicit ids remain supported for reusing
pre-existing resources; in that case a migration failure is fatal (the script never deploys first).

## 7. Testing strategy

- `@ponica/shared`: scheduler math, task/zero-gap derivation, preset table against spec §6.3,
  AI JSON parsing, version comparison, schemas (vitest).
- `@ponica/worker`: auth hashing/session helpers, invite-token claim rules, D1 rate-limit buckets and
  per-IP aggregate, push endpoint allowlist/cap/rebind guard, VAPID JWT + RFC 8291 encryption
  cross-checked with `http_ece` decryption, reminder builder/budget, AI error mapping (vitest).
- `@ponica/web`: i18n key parity + formatting helpers (vitest), browser audits via puppeteer-core
  against a real local `wrangler dev` instance (console errors, failed requests, horizontal
  overflow, 44 px targets, viewport meta, service worker registration, screenshots light/dark at
  390×844 and 1440×900).
- QA state matrix and flow proofs are listed in design-system §12 and implemented in `scripts/qa/`.

## 8. Known limits / open questions carried forward

1. **No physical-device test.** Safe areas, keyboard insets, installed-PWA status bar, rubber-band
   scroll and date pickers were verified only in emulated Chrome; iOS Safari + a mid-range Android
   device are still required before calling v1 finished.
2. Brand raster assets are generated by `scripts/generate-icons.mjs` from the one mark geometry (inline
   `BrandMark` + `--brand-forest`/`--brand-paper`/`--brand-amber-bright`); no placeholder glyph.
3. AI confidence is deliberately not shown; only health, issues, action and a suggestion footnote.
4. Yields, pH/EC/PPM logging and IoT sensors remain out of scope for v1.
5. `picomatch`-style upload validation trusts the declared MIME type plus a magic-byte sniff; HEIC
   is rejected with a clear message (phones convert to JPEG for the file input in practice).
6. **Household e-mail discovery:** `/api/auth/identify` tells a visitor whether an e-mail is provisioned
   (`password_required` / `setup_required` / 404); it is status-only and rate-limited (per-IP+e-mail and
   per-IP aggregate). Knowing the address is no longer enough to claim the account: the member needs the
   owner-issued single-use invite token. There is no e-mail delivery, so the owner must pass the token /
   invite link to the member out-of-band.
7. The upstream deploy workflow assumes Cloudflare Workers Builds is connected to the fork
   (`pnpm deploy`) or that the optional `.github/workflows/deploy.yml` has the two Cloudflare
   secrets. The one-click Deploy to Cloudflare button needs the real repo URL and real D1/KV ids —
   `wrangler.jsonc` ships placeholders and the setup guide explains the three values to replace.
8. **Upgrade note:** migration `0003_security_hardening.sql` adds the `batches.parent_batch_id`
   partial unique index. A fork that already contains duplicate successor batches must resolve them
   before applying the migration; the setup guide includes the pre-check SQL.
