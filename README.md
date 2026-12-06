# Ponica

**Bilingual (Bahasa Melayu + English) hydroponic log and zero-gap succession scheduler for Malaysian
beginner growers.** A self-hosted, installable Progressive Web App that runs entirely on your own
Cloudflare account — no subscription, no vendor account, no data leaving your Cloudflare resources.

<p align="center">
  <img src="apps/web/public/icons/icon-192.png" width="88" alt="Ponica mark: a net-pot slot grid with one slot sprouting" />
</p>

Ponica answers one question honestly each day: **what needs doing in the garden today?** Then it
removes the idle gap between harvests: when a batch is planned, Ponica computes the exact day to
sow the replacement in the nursery tray so the next seedling is ready the moment a slot frees up.

| Hari Ini (mobile) | Hari Ini (desktop) |
|---|---|
| ![Hari Ini on mobile](apps/web/public/screenshots/mobile-hari-ini.png) | ![Hari Ini on desktop](apps/web/public/screenshots/desktop-hari-ini.png) |

---



## Features

- **Today, decided for you.** Due tasks only — germination, AB nutrient top-up, harvest — with
  real dates, overdue-first ordering and one primary action each.
- **Zero-gap succession.** Every batch knows its harvest date and the nursery start date for its
  planned successor (`harvest − (germination + seedling days)`), visualised on the signature
  Overlap Timeline. One tap starts the linked nursery batch.
- **Four methods, local crops.** Kratky, DWC, NFT and Wick with method-specific beginner guidance.
  Built-in Malaysian presets (Kangkung, Sawi, Pak Choy, Salad, Bayam, Pudina) plus custom crops.
- **Honest growth log.** Germination → seedling → vegetative → ready to harvest → harvested, AB
  top-ups, notes, and harvest history per batch.
- **AI photo health check, on demand.** A compressed photo is stored privately in R2 and analysed
  by Cloudflare Workers AI (free tier only, default `@cf/google/gemma-4-26b-a4b-it`). The result is
  clearly labelled *AI suggestion, not a diagnosis*, auto-logged, and can suggest a stage change —
  never applies it silently.
- **Daily web-push reminders.** 08:00 MYT (00:00 UTC) cron for sow / AB top-up / harvest. Zero-config
  VAPID keys are generated on first boot into your KV.
- **Offline-first PWA.** Offline shell, dashboard snapshot, queued log writes that sync when you
  reconnect, installable manifest, light/dark themes, safe-area aware.
- **Bilingual everywhere.** BM primary, EN mirror — UI, dates, notifications and AI summaries.
- **Household-ready.** No public registration: the owner adds family members from Tetapan → Akaun, each
  sets their own password on first sign-in, and everyone shares the same systems, batches and logs.
- **Self-hosted update path.** In-app "update available" banner, 1-click GitHub Actions update that
  preserves your Cloudflare resource ids, and automatic D1 migrations on deploy.

## Architecture

A single Cloudflare Worker serves the Hono REST API and the built PWA assets from one domain.

```
Phone / browser (installable PWA)
  Vite + React + TanStack Router/Query + i18next
  Workbox service worker: offline shell, cached dashboard, push receiver, offline write queue
        │  HTTPS /api/*                         ▲ Web Push (VAPID, RFC 8291)
        ▼                                       │
Single Cloudflare Worker (Hono)
  session auth · dashboard/scheduler · batches/logs · AI scan · push · version check · cron
        │            │             │              │
        ▼            ▼             ▼              ▼
       D1            R2           KV        Workers AI (free tier)
   (SQLite)      (photos)   (VAPID, cache,
                             rate limits)
```

Monorepo layout:

```
apps/
  web/      Vite + React PWA (routes, screens, design system, service worker)
  worker/   Hono API, Drizzle D1 schema + migrations, push, AI, cron
packages/
  shared/   domain types, zod schemas, scheduler math, presets, AI parsing
docs/       technical spec, design system, API contract, implementation notes, setup guide
scripts/    icon generator, QA harness (browser audits + e2e)
```

## Quick start (local)

Requirements: Node 22+, pnpm 10+, and (for push testing) a localhost browser — the PWA itself works
over plain `http://localhost`.

```bash
pnpm install
pnpm db:migrate:local     # create the local D1 schema
pnpm dev                  # web on :5173, worker on :8787 (vite proxies /api)
```

Open <http://localhost:5173>. The first account you create becomes the instance owner. There is **no
public registration**: after that, the owner adds household members in **Tetapan → Akaun**, and each
member chooses their own password the first time they sign in. Household members share the same
garden log.
Local AI scans use the deterministic mock (`DEV_MOCK_AI=1` in `apps/worker/.dev.vars`) unless you
run the worker with `--remote` against a real Cloudflare AI binding.

Useful commands:

| Command | What it does |
|---|---|
| `pnpm dev` | web + worker dev servers |
| `pnpm build` | production PWA build into `apps/web/dist` |
| `pnpm preview` | build + local Worker serving the built PWA on :8787 |
| `pnpm typecheck` | TypeScript across all workspaces |
| `pnpm test` | unit tests (shared scheduler, worker crypto/services, web helpers) |
| `pnpm qa` / `pnpm qa:e2e` | headless-Chrome design/accessibility audit and end-to-end flow |
| `pnpm deploy:dry` | build + `wrangler deploy --dry-run` bundle check |
| `pnpm icons` | regenerate PWA icons from the one SVG mark |

## Deploy to your own Cloudflare account

**Prerequisites:** a GitHub account (copy/fork this repo) and a free Cloudflare account.

### Option A — "Deploy to Cloudflare" button (fastest)

Replace `OWNER` below with the GitHub repository that hosts your copy (or with this upstream repo),
then click:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/OWNER/ponica)

The button deploys one Worker (`ponica`) that serves the API and the PWA. Cloudflare will ask you to
authorise the resources in `apps/worker/wrangler.jsonc` (D1 database, R2 bucket, KV namespace, AI,
static assets, cron trigger).

### Option B — manual deploy (recommended for self-hosting)

```bash
pnpm install
pnpm --filter @ponica/worker exec wrangler login

# 1. create the resources (once)
pnpm --filter @ponica/worker exec wrangler d1 create ponica-db
pnpm --filter @ponica/worker exec wrangler r2 bucket create ponica-photos
pnpm --filter @ponica/worker exec wrangler kv namespace create KV

# 2. put the ids Cloudflare prints into apps/worker/wrangler.jsonc
#    d1_databases[0].database_id / kv_namespaces[0].id / r2 bucket_name
#    (the D1 binding name stays `DB`, so migrations keep working if you rename the database)

# 3. deploy: builds the PWA, applies D1 migrations remotely, deploys one Worker
pnpm deploy
```

Then open `https://ponica.<your-subdomain>.workers.dev` (or attach a custom domain) and create the
owner account. There is no public sign-up: the owner adds household members from **Tetapan → Akaun**.

### Continuous deployment with Cloudflare Workers Builds (recommended)

In **Workers & Pages → ponica → Settings → Build**:

- Build command: `pnpm install --frozen-lockfile && pnpm build`
- Deploy command: `pnpm --filter @ponica/worker exec wrangler d1 migrations apply DB --remote && pnpm --filter @ponica/worker exec wrangler deploy`
- Root directory: repository root

Every push to `main` then rebuilds the PWA, applies new migrations and redeploys. Alternatively use
the included `.github/workflows/deploy.yml` with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`
repository secrets.

### Configuration

`apps/worker/wrangler.jsonc` → `vars`:

| Variable | Default | Purpose |
|---|---|---|
| `APP_VERSION` | `1.0.0` | shown in Tetapan → Perihal; compared against upstream releases |
| `AI_VISION_MODEL` | `@cf/google/gemma-4-26b-a4b-it` | any Workers AI vision model you have free-tier access to |
| `UPSTREAM_REPO` | `owner/ponica` | GitHub repo checked by `GET /api/version` for update notes |

Optional local/CI variables (`.dev.vars`): `DEV_MOCK_AI=1` fake AI results, `PASSWORD_ITERATIONS`,
`SESSION_SECRET`. See `apps/worker/.dev.vars.example`.

### Web Push notes

- VAPID keys are generated on first request and stored in your KV — no CLI step.
- Push requires HTTPS; `*.workers.dev` and custom domains are fine, localhost works for dev.
- On iPhone/iPad, notifications only arrive for the PWA **installed to the home screen** (iOS 16.4+).
- The daily reminder runs at `0 0 * * *` UTC = **08:00 MYT**.

### AI free-tier notes

The scan uses Cloudflare Workers AI on the free tier (10,000 neurons/day). When the quota is spent,
the API returns `429 AI_DAILY_LIMIT_REACHED` and the app shows a clear message with the reset time
(08:00 MYT) — you can still log manually. Nothing bills over the free tier. If the default model is
retired upstream, point `AI_VISION_MODEL` at another Workers AI vision model.

## Updating a self-hosted instance

1. The app checks the latest upstream GitHub release once a day and shows an in-flow **"Versi baharu
   tersedia"** banner when you are behind (update check can be disabled by leaving the network as
   is — nothing auto-reloads).
2. In your GitHub repo, set the repository variable `PONICA_UPSTREAM_REPO` to `owner/ponica` of the
   upstream project (only needed if you copied rather than forked).
3. Actions → **Update from upstream** → *Run workflow*. The workflow merges the latest upstream
   release into your `main` **while preserving `apps/worker/wrangler.jsonc`**, so your D1/R2/KV ids
   are never overwritten. The push triggers Workers Builds, which applies new migrations and
   redeploys.

No Git CLI is required for either step.

## Data, privacy and security

- Everything is stored in **your** Cloudflare account: D1 (data), R2 (photos), KV (VAPID keys,
  caches, rate-limit counters). No analytics, no third-party fonts or scripts, no telemetry.
- The only outbound request is the GitHub release check, cached for 24 h in KV.
- Photos are private: served only through an authenticated route that checks ownership; the R2
  bucket has no public URL.
- Sessions: HttpOnly, SameSite=Lax cookies; tokens are stored hashed (SHA-256); passwords use
  PBKDF2-SHA256 with a per-user salt. There is no public registration: only the first-run owner
  account can be created publicly; the owner provisions household members inside the app and each
  member sets their own password on first sign-in. Members share the owner's garden data.
- Account deletion removes the account and its records; R2 photo objects are orphaned on delete by
  design (documented limitation) — delete the bucket to purge.

## Design, accessibility and quality bar

The UI follows the sibling **Finora** app's design system **one-to-one** — both apps share one visual
language: the same deep-navy + jade "financial cockpit" identity, Plus Jakarta Sans, token roles,
component class contract and shell (SiteNav sidebar / TopBar + TabBar, both themes) — applied to
Ponica's content and flows. Ponica ships a strict written design contract in
[`docs/design-system.md`](docs/design-system.md): one jade accent, real data only, text-not-colour-only
state, 44 px targets, WCAG 2.2 AA both themes, reduced motion, complete BM + EN copy, and a mobile-native
platform layer (safe areas, `100dvh`, 16 px touch fields, transparent tap highlight, gated hover,
`overscroll-behavior`, light/dark `theme-color`, installable manifest). The QA harness (`pnpm qa`) audits
the built app in real headless Chrome: console errors, failed requests, horizontal overflow, tap targets,
focus, i18n key parity, static design-slop scan, PWA checks and screenshots.

Mobile-native note: notch/safe-area, software-keyboard insets, rubber-banding and installed-PWA
status-bar behaviour can only be *finally* verified on a physical iPhone and Android device — see
[`docs/implementation-notes.md`](docs/implementation-notes.md) §8. Automated checks cover everything
else; the machine-generated evidence lives in [`docs/qa-report.md`](docs/qa-report.md) and is regenerated
by the final design-QA run.

## Tech stack

Vite 8 · React 19 · TypeScript · TanStack Router + Query · i18next · Workbox · Plus Jakarta Sans
(self-hosted, SIL OFL) · Lucide icons — Hono 4 · Cloudflare Workers, D1, R2, KV, Workers AI, Cron
Triggers, Static Assets · Drizzle ORM · vitest · puppeteer-core.

## License

[MIT](LICENSE). Brand mark and copy are part of the project.
