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
   (SQLite +     (photos)   (VAPID keys,
    rate limits,             release cache)
    audit trail)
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

Open <http://localhost:5173>. The first account you create becomes the instance owner (password at
least 12 characters). There is **no public registration**: after that, the owner adds household
members in **Tetapan → Akaun** and the app shows a single-use **invite link/token once** (valid 7
days) to pass to the member. The member accepts it and chooses their own password on first sign-in.
Household members share the same garden log.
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
| `pnpm deploy` | build + remote migrations + deploy (auto-provisions D1/KV/R2 on a fresh account) |
| `pnpm deploy:dry` | build + `wrangler deploy --dry-run` bundle check |
| `pnpm icons` | regenerate PWA icons from the one SVG mark |

## Deploy to your own Cloudflare account

**Prerequisites:** a GitHub account (copy/fork this repo) and a free Cloudflare account.

### Option A — "Deploy to Cloudflare" button (fastest)

Click the button below to deploy this repository (`aufnasa/ponica`) into your own Cloudflare
account. If you want the deployment to come from **your fork** instead, replace
`aufnasa/ponica` in the URL with your repository:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/aufnasa/ponica)

The button is the fully automatic path: Cloudflare clones the repo to your account, **provisions
D1 + R2 + KV for you**, deploys the Worker, and configures Workers Builds (plus preview URLs) on the
new repository — no resource ids to copy and no manual commands.

### Option B — deploy from your terminal (also auto-provisions)

```bash
pnpm install
pnpm --filter @ponica/worker exec wrangler login

# builds the PWA, auto-provisions D1/KV/R2 on the first run, applies migrations, deploys
pnpm deploy
```

Requires Wrangler ≥ 4.45 (the repo pins a current 4.x once installed). The committed
`apps/worker/wrangler.jsonc` deliberately contains **no account ids** — Wrangler's automatic resource
provisioning creates and links D1, KV and R2 on the first deploy, then writes the ids into your local
config copy.

**Reusing existing resources instead?** Create them once and put their ids in
`apps/worker/wrangler.jsonc` (this also skips auto-provisioning):

```bash
pnpm --filter @ponica/worker exec wrangler d1 create ponica-db
pnpm --filter @ponica/worker exec wrangler r2 bucket create ponica-photos
pnpm --filter @ponica/worker exec wrangler kv namespace create KV
```

Then open `https://ponica.<your-subdomain>.workers.dev` (or attach a custom domain) and create the
owner account (password at least 12 characters). There is no public sign-up: the owner adds
household members from **Tetapan → Akaun**, which returns a one-time invite link/token to share with
the member (valid 7 days; remove and re-add a member to renew it).

### Continuous deployment with Cloudflare Workers Builds (recommended)

Connect the repo once in **Workers & Pages → ponica → Settings → Build → Connect**, then set exactly
these values (they match the screens in the Cloudflare dashboard):

| Setting | Value |
|---|---|
| Production branch | `main` |
| Disable builds | off |
| **Build command** | `pnpm build` |
| **Deploy command** | `pnpm run deploy:ci` |
| **Root directory** | `/` (repository root, **not** `apps/worker`) |
| Build watch paths | include `*`; exclude `node_modules/**,.git/` |

Workers Builds installs dependencies itself (`pnpm install --frozen-lockfile`), so the build command
only needs to build the PWA. `pnpm run deploy:ci` runs `scripts/deploy-ci.mjs`: on an existing
installation it applies the remote D1 migrations then deploys; on a **fresh account** it performs the
first `wrangler deploy` (which auto-provisions D1/KV/R2), then applies migrations. No manual resource
creation or id copying is needed, matching the Deploy button.

#### Preset the settings (optional, from your terminal)

Cloudflare stores Workers Builds CI settings in Cloudflare itself — **not** in `wrangler.jsonc` or
`package.json` — so a repository alone cannot preset them. You can set them through the Builds API
instead of typing them in the dashboard:

```bash
# user-owned API token: Account → Workers Builds Configuration (Edit)
#                        Account → Workers Scripts (Read)
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... pnpm setup:builds
```

This looks up the Worker tag and PATCHes `build_command`, `deploy_command` and `root_directory` to the
values above; then check **Settings → Build** and select **Retry deployment**. Only the production
branch is touched — Preview builds keep their own Preview command if you enable Previews. Under the
hood it is the documented Builds API `PATCH /accounts/{account_id}/builds/workers/{worker_tag}`
([Cloudflare docs](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/)).

#### Why the default deploy command fails

This is a pnpm monorepo: `wrangler` is a devDependency of `apps/worker`, not the repo root, and there
is no `wrangler.jsonc` at the root. The Workers Builds default `npx wrangler deploy` therefore fails
with **`wrangler: not found`** — even though the build step succeeds. Use `pnpm run deploy:ci` (or the
explicit `pnpm --filter @ponica/worker exec wrangler deploy`).

#### Resource ids

A fresh deploy needs **no ids**: Wrangler automatic provisioning (Wrangler ≥ 4.45) creates and links
D1/KV/R2. The repo therefore commits `wrangler.jsonc` without account-specific ids. Two exceptions:

- **Reusing existing resources** (e.g. you already deployed with the button or an older version):
  add their ids to `apps/worker/wrangler.jsonc` and commit — `scripts/deploy-ci.mjs` then never deploys
  before a migration failure.
- **Provisioning denied** by the Workers Builds build token: create the resources once (`wrangler d1
  create ponica-db`, `wrangler kv namespace create KV`, `wrangler r2 bucket create ponica-photos`),
  add the ids, and commit; or select a custom build API token with D1/KV/R2 edit in
  **Settings → Build → API token**.

If Workers Builds reports an authentication error, add `CLOUDFLARE_API_TOKEN` +
`CLOUDFLARE_ACCOUNT_ID` under **Settings → Build → Build variables and secrets** (Workers Builds
usually injects these automatically once the Worker is connected).

#### Common first-build errors

| Error in the build log | Cause / fix |
|---|---|
| `sh: 1: wrangler: not found` | Deploy command is still the Cloudflare default. Set **Deploy command** to `pnpm run deploy:ci` (or `pnpm --filter @ponica/worker exec wrangler deploy`). |
| `The database 00000000-0000-0000-0000-000000000000 could not be found [code: 7404]` | An old/placeholder D1 id is in `apps/worker/wrangler.jsonc`. Remove the id (fresh deploy, auto-provisioned), or replace it with a real one from `wrangler d1 create ponica-db`. |
| `KV namespace … not found` / a binding validation error on upload | Remove the placeholder KV id (auto-provisioned) or create the namespace and use its real `id`; make sure an existing R2 bucket name is real too. |
| Resource provisioning denied during the first deploy | The Workers Builds build token lacks D1/KV/R2 creation permission. Create the resources manually and commit their ids, or use a custom build API token with D1/KV/R2 edit. |
| `Authentication error` / `Failed to authenticate` | Add `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` under **Settings → Build → Build variables and secrets**. |

You can also run the migration by hand to confirm the ids before pushing:

```bash
pnpm --filter @ponica/worker exec wrangler d1 migrations apply DB --remote
```

Every push to `main` then rebuilds the PWA, applies new migrations and redeploys. If you would rather
not configure Workers Builds at all, the included `.github/workflows/deploy.yml` is a fully
repository-preset alternative: add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as GitHub
Actions secrets and it runs `pnpm typecheck` + `pnpm test`, then `scripts/deploy-ci.mjs` (same
first-run provisioning), keeping the Cloudflare credentials out of the install/build steps and
pinning every action to a commit SHA.

#### Keeping a separate deployment repo in sync (optional)

**Most self-hosters do not need this.** If Cloudflare Workers Builds deploys directly from the
repository you cloned or forked, keep deploying from that repository and skip this section.

This is for a **two-repo mirror** setup: this repository (`aufnasa/ponica`) is the canonical source,
while Cloudflare deploys from a separate repo — for example `ahmadauf98/ponica`. The workflow
[`.github/workflows/sync-from-upstream.yml`](.github/workflows/sync-from-upstream.yml) ships with this
repo and is mirrored into the deployment repo. It is **opt-in**: a fresh clone or fork contains the
file, but the job skips until its owner enables it, so local customisations are never overwritten
automatically.

In the **deployment repository** (not this one), enable mirroring once:

```bash
gh variable set PONICA_SYNC_ENABLED --repo <owner>/<deployment-repo> --body true
# Optional, defaults to aufnasa/ponica:
gh variable set PONICA_UPSTREAM_REPO --repo <owner>/<deployment-repo> --body aufnasa/ponica
```

Then either wait for the scheduled run (every 30 minutes) or trigger one now:

```bash
gh workflow run sync-from-upstream.yml --repo <owner>/<deployment-repo>
# or: GitHub -> deployment repo -> Actions -> Sync deployment repo -> Run workflow
```

Each run:

- clones `https://github.com/<PONICA_UPSTREAM_REPO>` (public, anonymous),
- fast-forwards/force-with-lease-pushes `main` into the deployment repo using its own credential,
- is a no-op when both repos already point at the same commit (no useless builds),
- never runs in this public repo or in a fork that has not set `PONICA_SYNC_ENABLED=true`.

Because the update is a normal push, Cloudflare Workers Builds on the deployment repo should rebuild
and redeploy automatically. If it does not (for example the GitHub App authorization expired), use
the dashboard's **Retry deployment** or deploy the synced commit with `pnpm deploy`.

**Workflow files need a PAT.** GitHub does not allow a repository's `GITHUB_TOKEN` (a GitHub App
token) to create or update files under `.github/workflows/`. Code, docs and config sync with no
secrets; when the upstream changes a workflow file, create a fine-grained PAT with
**Contents: Read and write** and **Workflows: Read and write** on the deployment repo and store it as
a secret there:

```bash
gh secret set PONICA_SYNC_TOKEN --repo <owner>/<deployment-repo>
```

The workflow automatically prefers `PONICA_SYNC_TOKEN` over `GITHUB_TOKEN`; without it, workflow-file
commits are rejected and must be applied manually.

**Actions minutes:** scheduled runs in a **private** deployment repo bill at least one Actions
minute each. The 30-minute schedule is about 1,440 minutes/month, inside the free 2,000-minute
allowance; a 15-minute schedule (about 2,880) would exceed it. A **public** deployment repo uses no
Actions minutes, so it can use a tighter cron by editing the workflow's `schedule`. GitHub can delay
scheduled runs — use the manual trigger for an immediate sync.

### Configuration

`apps/worker/wrangler.jsonc` → `vars`:

| Variable | Default | Purpose |
|---|---|---|
| `APP_VERSION` | `1.0.0` | shown in Tetapan → Perihal; compared against upstream releases |
| `AI_VISION_MODEL` | `@cf/google/gemma-4-26b-a4b-it` | any Workers AI vision model you have free-tier access to |
| `UPSTREAM_REPO` | `aufnasa/ponica` | GitHub repo checked by `GET /api/version` for update notes |

Optional local/CI variables (`.dev.vars`): `DEV_MOCK_AI=1` fake AI results and `PASSWORD_ITERATIONS`
(PBKDF2-SHA256 iterations). There is **no session secret**: sessions are self-contained HttpOnly
`__Host-ponica_session` cookies whose SHA-256 hash is stored in D1. `PASSWORD_ITERATIONS` defaults to
**100 000** — the Workers Web Crypto maximum for PBKDF2 — and is clamped to **10 000–100 000**.
Values above the cap fail at runtime (HTTP 500 on sign-up/sign-in), so lower it only for local/QA
speed and never raise it in production. See
`apps/worker/.dev.vars.example`.

### Web Push notes

- VAPID keys are generated on first request and stored in your KV — no CLI step.
- Push requires HTTPS; `*.workers.dev` and custom domains are fine, localhost works for dev.
- Subscriptions are restricted to the official HTTPS browser push services (FCM, Mozilla autopush,
  Apple, WNS), capped at 10 per account, and never moved between accounts; sends time out after 5 s
  and never follow redirects.
- On iPhone/iPad, notifications only arrive for the PWA **installed to the home screen** (iOS 16.4+).
- The daily reminder runs at `0 0 * * *` UTC = **08:00 MYT**, with at most 40 outbound sends per run
  (a larger due list is truncated and logged).

### AI free-tier notes

The scan uses Cloudflare Workers AI on the free tier (10,000 neurons/day). When the quota is spent,
the API returns `429 AI_DAILY_LIMIT_REACHED` and the app shows a clear message with the reset time
(08:00 MYT) — you can still log manually. Nothing bills over the free tier. If the default model is
retired upstream, point `AI_VISION_MODEL` at another Workers AI vision model.

## Updating a self-hosted instance

1. The app checks the latest upstream GitHub release once a day and shows an in-flow **"Versi baharu
   tersedia"** banner when you are behind (update check can be disabled by leaving the network as
   is — nothing auto-reloads).
2. In your GitHub repo, set the repository variable `PONICA_UPSTREAM_REPO` to `aufnasa/ponica` (or
   upstream project (only needed if you copied rather than forked).
3. Actions → **Update from upstream** → *Run workflow*. The workflow merges the latest upstream
   release into your `main` **while preserving `apps/worker/wrangler.jsonc`**, so your D1/R2/KV ids
   are never overwritten. The upstream tag/ref is passed through `env:`, validated with
   `git check-ref-format`, never interpolated into shell text, and every action is pinned to a commit
   SHA under least-privilege permissions. The push triggers Workers Builds, which applies new
   migrations and redeploys.

No Git CLI is required for either step.

## Data, privacy and security

- Everything is stored in **your** Cloudflare account: D1 (data, sessions, invite-token hashes,
  rate limits, audit trail), R2 (photos), KV (VAPID keys and the release cache). No analytics, no
  third-party fonts or scripts, no telemetry.
- **Outbound requests** are limited to three paths: the GitHub release check (`api.github.com`,
  cached 24 h in KV), Web Push deliveries to the allowlisted official push services, and Workers AI
  inference through the Cloudflare binding. (The update check is not the only outbound request —
  Web Push deliveries are a second, user-initiated path.)
- Photos are private: served only through an authenticated route that checks household ownership; the
  R2 bucket has no public URL. System/account deletion purges the household's photo objects in bounded
  batches, so photos do not outlive the data by design.
- Sessions: `__Host-ponica_session` cookie over HTTPS (HttpOnly, SameSite=Lax, 30 days); only the
  SHA-256 hash of the token is stored; passwords use PBKDF2-SHA256 with a per-user salt and **100 000**
  iterations by default (the Workers Web Crypto maximum; minimum 10 000 for local/QA), and are at
  least 12 characters.
- **Invite-only accounts:** there is no public registration — only the first-run owner account can be
  created publicly. The owner provisions members in-app and hands over a single-use invite token
  (stored only as a hash, 7-day expiry); the member claims it and sets their own password. Members
  share the owner's garden data.
- **Abuse and audit controls:** D1 atomic rate limits on the auth endpoints (per-IP+e-mail plus a
  per-IP aggregate), `/api/push/test` and AI scans; push endpoints are allowlisted against SSRF;
  `audit_events` records auth/membership/account events for the operator. Security headers
  (nosniff, no-referrer, frame-deny/CSP, no-store, HSTS on HTTPS) are set on every API response.
- **Account deletion** removes the account and its records; the sole owner's deletion cascades the
  household and purges its R2 photos.

## Design, accessibility and quality bar

The UI is built on one shared design-system contract: a deep-navy + jade "instrument cockpit"
identity, Plus Jakarta Sans, token roles, a component class contract and a shell (SiteNav sidebar /
TopBar + TabBar, both themes), applied to Ponica's content and flows. Ponica ships a strict written
design contract in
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
(self-hosted, SIL OFL) · Lucide icons — Hono 5 · Cloudflare Workers, D1, R2, KV, Workers AI, Cron
Triggers, Static Assets · Drizzle ORM · vitest · puppeteer-core.

## License

[MIT](LICENSE). Brand mark and copy are part of the project.
