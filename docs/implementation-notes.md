# Ponica implementation notes (as built)

Companion to [`technical-spec.md`](technical-spec.md) (product + stack) and
[`design-system.md`](design-system.md) (visual contract). This file records the decisions taken
while the code was written, so the next engineer does not have to reverse-engineer them. Where the
proposed docs and the code disagree, **this file wins until the proposed docs are updated**.

## 1. Stack as built

- **Monorepo:** pnpm workspaces → `@ponica/shared`, `@ponica/web`, `@ponica/worker`.
- **Web:** Vite 8 + React 19 + TypeScript strict, TanStack Router (code-based route tree) +
  TanStack Query, i18next/react-i18next, own CSS (Finora tokens + base + Finora `system.css` verbatim +
  the shell-scroll adaptation block + `ui`/`sheet`/product/feature CSS), Workbox `injectManifest` service
  worker via `vite-plugin-pwa`, self-hosted Plus Jakarta Sans variable font, Lucide icon adapter.
- **Worker:** Hono 4 on a single Cloudflare Worker. D1 (Drizzle ORM for queries, hand-written SQL
  migrations), R2 for photos, KV for VAPID keys + version cache + rate limits, Workers AI for the
  photo scan, Cron Trigger for reminders, Workers Static Assets for the PWA.
- **Shared:** domain types, zod schemas, zero-gap scheduler math, crop/method presets, task
  derivation, AI prompt/JSON parsing, version comparison, id helpers. No runtime dependencies
  beyond `zod`.

## 2. Decisions and deviations from the proposed spec

| # | Decision | Why |
|---|---|---|
| D1 | **Session auth implemented in the Worker, not Better Auth.** `user` + `session` tables, PBKDF2-SHA256 password hashes (iteration count from `PASSWORD_ITERATIONS`, default 60 000), SHA-256 session-token hashes in D1, HttpOnly `ponica_session` cookie, KV login/identify rate limits. The `/api/auth/*` surface is documented in `api-contract.md`. | Better Auth adds a large dependency tree and a second schema owner for a self-hosted app; the required behaviour (invite-only owner + household members, session cookie, password setup) is small enough to own and is unit-tested. |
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
| D15 | **The UI is Finora's design system ported one-to-one.** `tokens.css` is Finora's token file (deep-navy + jade, neutral OKLCH dark, Plus Jakarta Sans), `base.css` is Finora's base + a Ponica-native element layer, and `system.css` is Finora's stylesheet verbatim followed by one clearly-marked shell-scroll adaptation block. Screens follow the Finora pattern mapped in design-system §8; product content, copy and flows stay Ponica's. During the staged port a temporary legacy-token alias block in `tokens.css` kept not-yet-ported CSS compiling; it was removed when the port completed, so the token file is now exactly Finora's. | The product owner asked for the Ponica UI to follow the sibling Finora app one-to-one: one visual language and one component contract across both apps, while Ponica keeps its own product and data. Sharing the exact token/class contract removes per-screen design drift and makes the QA checks (tokens, classes, AA bar) reusable. |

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
- Login, identify and first-login password setup are KV rate-limited (10/5 min per IP+e-mail); AI scans rely on Workers AI's own quota
  and additionally map quota errors to a clear 429.
- Photo keys are namespaced by user id; access checks run before R2 reads.
- No analytics, no third-party requests at runtime (font, icons, everything is bundled). The only
  outbound request is the update check to `api.github.com`, cached 24 h in KV.

## 6. Design and mobile-native baseline

- The token roles from design-system §14 (Finora's, now byte-for-byte) are the only source of
  colour/radius/type: `styles/tokens.css` is Finora's token file exactly (no aliases) plus the flat-surface
  amendment below (the `--shadow-*` roles were retired on 6 December 2026),
  `styles/system.css` is Finora's stylesheet verbatim — two retired-token value fixes in the file viewer and
  every hover rule capability-gated — plus the marked shell-scroll block, and CSS that Finora does not own
  (`components/ui/ui.css` + `sheet.css`, `components/product/product.css`, feature CSS) uses the same
  tokens. QA fails the build if a feature CSS file contains a raw hex colour, a gradient outside the
  hero/token layer, any `box-shadow` (flat rule), a non-1 px border width, or a `backdrop-filter` outside the
  sanctioned sheet/tab-bar/file viewer surfaces.
- Mobile-native baseline is applied in `styles/base.css` (Finora's base + the marked "Ponica native layer";
  see frontend contract §3): viewport `viewport-fit=cover` + `interactive-widget=resizes-content`, light/dark
  `theme-color` synced from the explicit `THEME_COLORS` map in `lib/theme.tsx` (`#f4f6f8` / `#0a0a0a`, also
  pinned by the pre-paint background in `index.html`), transparent tap highlight, `overscroll-behavior:
  none`, 16 px touch inputs (`@media (pointer: coarse)` raises `--text-field` and the field classes, so
  class-based fields never stay at the 14 px desktop size), `touch-action: manipulation`, `user-select` only
  on controls, `100dvh`, safe-area padding on the top bar, tab bar, sheet and sticky footers, hover rules
  behind `(hover: hover) and (pointer: fine)`, reduced-motion collapse.
- The shell keeps Finora's visual composition but scrolls the internal `.page-wrap` region instead of the
  document (system.css "Ponica shell adaptation" block): `.app` internal-scroll flex/grid layout, sticky
  `.sticky-foot` parked above the tab bar on phones, `.shell-notices` for the two `.note` banners, control
  router anchors without the prose hover underline, and `/masuk` on the bare `.auth-root` shell with no
  sidebar or bars. Real-hardware verification of notch/safe-area, keyboard insets, rubber-banding, tap
  highlight and installed-PWA behaviour is **documented as pending** (no physical device in the build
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
- **Top-bar scroll edge effect**: elevation appears only when content is scrolled beneath it; pushed
  screens (system detail, batch detail, scan, add batch) show Finora's back control in the top bar instead
  of the brand, with the inline title fading in once the page title scrolls away.
- **Shell notices + quick-add**: the update and offline banners are compact Finora `.note` notices inside
  `.shell-notices` (text-link action + icon-button dismiss, never blocking the page); the `+ Rekod` sheet
  is a Finora `.row` list of quick actions (*Batch baharu*, *Top-up AB*, *Imbas AI*, *Nota*) followed by
  the same `.field`/`.input` contract for the inline amount/note forms.
- **Photo viewing**: R2 photos open in an in-app ink lightbox (Escape, backdrop tap, focus restore,
  pinch-zoom allowed) instead of a new browser tab.
- **Keyboard hints**: `enterKeyHint` on auth fields, `inputMode`/`autocomplete` already on numeric and
  identity fields; no `maximum-scale`.
- **PWA chrome**: `theme-color` for both metas is synced from an explicit `THEME_COLORS` map in
  `lib/theme.tsx` (light `#f4f6f8`, dark `#0a0a0a`), matching the pre-paint background pinned in
  `index.html`; dark mode also flips the iOS standalone `apple-mobile-web-app-status-bar-style` meta from
  `default` to `black`, so installed status-bar glyphs stay legible in both themes.
- **Icon system**: one adapter (`src/components/ui/icons.tsx`) wraps **Lucide** (`lucide-react`, the
  same icon family Finora uses) and keeps the app-wide glyph language (`aria-hidden` always,
  `currentColor`, shared stroke conventions). Feature icon modules re-export through it, so the whole UI
  (shell, screens, toasts) shares one icon language; swapping the library is a one-file change. Brand
  mark, crop glyphs and hydroponic method glyphs remain hand-drawn identity assets.
- **Auth screen**: follows the Finora Login design one-to-one — one centred `.auth-card.card` on the
  canvas inside the bare `.auth-root` shell, brand mark + wordmark row with the BM/EN segmented control,
  `.field`/`.input` form contract, 44 px `.icon-btn.auth-reveal` password reveal, one primary CTA and a
  shield privacy footnote. First run (0 users) is the owner-registration card (e-mail + password + confirm
  + three first-run steps). Once accounts exist it is an identify flow: e-mail → password, or
  create-password for an owner-provisioned member; there is no registration affordance. Ponica keeps the
  flow and copy; the visual layer is Finora's (see §6d).
- **Sign-out is a full navigation**: after clearing the session the shell replaces to `/masuk` with a full
  page load, so no still-mounted query can refetch with the dead cookie (console-clean boot, in-memory data
  dropped). Account deletion re-applies the accurate anonymous session before the route guard runs.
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

## 6c. Household accounts and data scoping

Ponica is a single-household self-hosted app, so accounts and data are separate concerns:

- **Accounts** (`users`, `sessions`, `user_settings`, `push_subscriptions`) belong to the person:
  language, theme and notification preferences are per account.
- **Garden data** (`hydro_systems`, `crops` custom rows, `batches`, `batch_logs`, R2 photo keys) belongs
  to the **household**, identified by the owner's user id. `users.household_id` points members at that
  owner; middleware resolves `dataUserId` for every domain request, so the owner and members read and
  write the same systems/batches/logs, and members can open household photos.
- **Provisioning:** first-run owner registration only; afterwards the owner adds members by e-mail.
  Members are `invited` (`password_hash = ''`) until they set a password on first sign-in. The
  `identify` endpoint reveals only `password_required` / `setup_required` (or 404) and is rate-limited;
  e-mail exposure is limited to "is this address provisioned on this instance", which is helpful for
  the household and carries no public registration side effect.
- **Removal/deletion:** the owner can remove members; a member deleting their account only removes
  their membership, while the owner can delete the household only after removing members (sole-owner
  deletion keeps the full cascade).
- **Reminders** are computed once per household batch and fanned out to every active member's devices,
  each with their own preferences and locale.

## 6d. Finora design port (6 December 2026)

**Flat-surface amendment (6 December 2026).** The owner removed elevation shadows and standardised every
component border on the 1 px hairline. All `box-shadow` declarations were deleted (cards, buttons, sheets,
toasts, tab bar, FAB ring, sticky footer, photo viewer, product instruments) and the `--shadow-*` token roles
were removed from `tokens.css`; elevation is now the 1 px `.card`/`.sheet` border plus the surface ladder and
the scrim. Wrapper focus rings that used to be box-shadow glows (`.search:focus-within`,
`.input-group:focus-within`) are now real `outline: 2px solid var(--focus)` rings, so keyboard focus stays
visible; every border width is 1 px (0 means none). The design-QA static audit enforces both rules.

Decision D15: the UI was ported one-to-one onto the sibling Finora app's design system; the old Ponica
green palette, previous typeface and older component contract are retired. The port is **complete**.

- **Token layer:** `styles/tokens.css` is Finora's token file **exactly** (358 lines, no alias block) —
  paper/ink/jade roles, neutral OKLCH dark ladder (dark `--canvas` authored as `#0a0a0a` then
  `oklch(14.5% 0 none)`), Plus Jakarta Sans, radius/space/motion/layout roles, brand-mark tokens,
  reduced-transparency/contrast and iOS field overrides. The temporary legacy-name aliases used during the
  staged port were deleted when the port completed.
- **Base layer:** `styles/base.css` is Finora's base verbatim plus a clearly-marked **"Ponica native
  layer"** (`#root` viewport height/isolation, `[hidden]`, `img { object-fit: cover }`, control
  `user-select`/`touch-callout`/`touch-action`, and the coarse-pointer block that raises `--text-field` to
  16 px and sets 16 px on `input, textarea, select, .input, .select, .textarea`).
- **System layer:** `styles/system.css` is Finora's stylesheet verbatim with two retired-token value fixes
  in the file viewer (backdrop `var(--ink-surface)`, preview canvas `var(--surface)`) and **every hover rule
  capability-gated** behind `(hover: hover) and (pointer: fine)`, followed by the clearly-marked "Ponica
  shell adaptation — scrolling mechanics only" block: `.app` internal-scroll flex/grid layout, `.app-main`,
  the internal `.page-wrap` scroller, suppressed `#main` focus ring, `.page-wrap.is-auth`, the bare
  `.auth-root`, `.shell-notices`, `:has(.sticky-foot)` clearance + sticky footer (parked above the tab bar
  on phones, flush on desktop), `.topbar.is-elevated`, route-enter keyframes, control-shaped anchor links
  without the prose underline (hover-gated too), quick-add rows,
  reduced-transparency opaque tab bar and `.sheet-grab`.
- **Shell:** Finora's SiteNav/TopBar/TabBar composition and classes (`components/shell/*`). Sidebar = brand
  wordmark + amber dot + the bilingual `nav.brandSub` subtitle, Rekod CTA, nav items, today instrument card,
  privacy line. Top bar shows the pushed-route back control (system detail, batch detail, scan, add batch)
  via `backTargetFor()`, otherwise brand + inline title with `.is-condensed`/`.is-elevated`. Tab bar = four
  tabs + raised add. The quick-add sheet uses Finora `.row` list markup; the update/offline banners are
  compact Finora `.note` notices in `.shell-notices`. `/masuk` renders the bare `.auth-root` shell.
- **Primitives:** `components/ui/**` emit the Finora class contract (`.btn`, `.card`, `.row`, `.badge`,
  `.note`, `.field`, `.sheet`, …). Badge/Note legacy `leaf` maps internally to the jade family, Chip renders
  Finora's `.filter`, Row carries a complete `.icon-tile tone-*`, Progress uses
  `.progress` + `.progress-fill` (`--value`) + `.progress-caption`, Stat hint is `.stat-sub`. Finora-less
  primitives live in `ui.css`; the sheet chrome (including the `body:has(.sheet-backdrop) .page-wrap` scroll
  lock) lives in `sheet.css`. Icons are Lucide with all old export names kept.
- **Product components:** `components/product/` + `product.css` with `tone.ts` mapping Ponica identity tones
  to Finora's seven families (`leaf→cyan, water→blue, sun→amber, clay→rose, sky→slate, plum→violet,
  slate→slate`); jade stays reserved for action/progress/selection.
- **Screens:** each screen follows the Finora pattern mapped in design-system §8 (Hari Ini → Ringkasan
  cockpit, Masuk → Login, Sistem → Folder list/detail, Tanam → Folder list, Batch detail → Folder detail,
  Tambah batch → add form, Imbas AI → scanner, Tetapan → Tetapan) while keeping Ponica's content, copy,
  flows and signature instruments.
- **Theme + PWA chrome:** `lib/theme.tsx` syncs both `theme-color` metas from an explicit `THEME_COLORS` map
  (light `#f4f6f8`, dark `#0a0a0a`); `index.html` pins the pre-paint background and the apple/PWA meta; the
  manifest keeps Finora's brand install identity (`theme_color` `#1d5a43`, `background_color` `#f7f4ea`).
- **i18n:** one bilingual key pair was added during the port — `common.nav.brandSub` ("Jurnal hidroponik" /
  "Hydroponic log") for the sidebar brand subtitle; nothing else changed.
- **Removed dependencies:** the previous font-source package (Plus Jakarta Sans is self-hosted in
  `src/assets/fonts` and loaded by `@font-face`) and the previous icon package (replaced by `lucide-react`
  through the one adapter).
- **Evidence:** the final `pnpm qa` / `pnpm qa:e2e` runs regenerate [`qa-report.md`](qa-report.md) and the
  install screenshots against the ported tree; no measurement numbers are hand-written.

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
2. Brand raster assets are generated by `scripts/generate-icons.mjs` from the one mark geometry (inline
   `BrandMark` + `--brand-forest`/`--brand-paper`/`--brand-amber-bright`); no placeholder glyph.
3. AI confidence is deliberately not shown; only health, issues, action and a suggestion footnote.
4. Yields, pH/EC/PPM logging and IoT sensors remain out of scope for v1.
5. `picomatch`-style upload validation trusts the declared MIME type plus a magic-byte sniff; HEIC
   is rejected with a clear message (phones convert to JPEG for the file input in practice).
6. **Household e-mail discovery:** `/api/auth/identify` tells a visitor whether an e-mail is provisioned
   (`password_required` / `setup_required` / 404). This is needed for the owner-provisioned flow and is
   acceptable on a self-hosted single-household instance; it is rate-limited (10/5 min per IP+e-mail).
   There is no e-mail delivery, so the owner must tell the member they were added.
7. The upstream deploy workflow assumes Cloudflare Workers Builds is connected to the fork
   (`pnpm deploy`). The one-click Deploy to Cloudflare button needs the real repo URL and real D1/KV
   ids — `wrangler.jsonc` ships placeholders and the setup guide explains the three values to
   replace.
