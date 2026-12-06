# Ponica — v1 Technical Specification

**Version:** 1.0.0  
**Status:** Implemented in v1.0.0. This document remains the product/stack intent; the code-level decisions,
deviations and their rationale are recorded in [`implementation-notes.md`](implementation-notes.md), the runtime
API shape in [`api-contract.md`](api-contract.md), and the verification evidence in [`qa-report.md`](qa-report.md).  
**Target Stack (as built):** Monorepo (Vite + React + TanStack | Hono + Cloudflare Workers + D1 + R2 + KV + Workers AI),
with session auth implemented in the Worker instead of Better Auth (see implementation notes D1).  
**Deployment Model:** Open-source, self-hosted only via one-click **"Deploy to Cloudflare"** (single Worker)

---

## 1. Executive Summary

**Ponica** is a bilingual (**Bahasa Melayu + English**) Progressive Web App (PWA) built for local beginner hydroponic hobbyists. It solves two core beginner pain points:

1. **Simple Growth & Nutrient Tracking:** Adapts to the user's hydroponic strategy (Kratky, DWC, NFT, Wick), provides local crop presets (plus custom crops), tracks simple growth stages and AB fertilizer top-ups, and offers on-demand AI photo health checks that auto-log plant condition.
2. **Zero-Gap Succession Scheduling:** Calculates exact overlap dates to start germinating the next batch of seeds so seedlings are ready to transplant the moment a growing slot is harvested—eliminating unproductive idle time.

---

## 2. Scope & Boundaries

### In Scope (v1)
* Hydroponic method selection (Kratky, DWC, NFT, Wick) tailoring default schedules & beginner guidance
* Local Malaysian crop presets (e.g., Sawi, Kangkung, Pak Choy, Lettuce/Salad, Bayam, Mint/Pudina) + user-defined custom crops
* Growing slot management & **Zero-Gap Succession Scheduler**
* Simple growth-stage tracking (`germination` → `seedling` → `vegetative` → `ready_to_harvest` → `harvested`) & AB fertilizer top-up reminders
* **Web Push Notifications** via Cloudflare Cron Triggers (auto-generated VAPID keys on first boot)
* On-demand **AI Plant Condition Analysis** via Cloudflare Workers AI (free tier only) with client-side image compression, R2 photo storage, auto-inserted logs, and clear daily-limit error handling
* Bilingual UI, notifications, and AI summaries (**BM + EN**)
* Single-Worker monorepo deployable via **"Deploy to Cloudflare"** button
* In-app **"Update Available"** banner + 1-click GitHub Actions upstream updater + automatic D1 migrations

### Explicitly Out of Scope (v1)
* Hosted multi-tenant public SaaS or user billing/subscriptions
* BYOK (Bring Your Own Key) or external paid AI APIs
* IoT hardware/sensor integrations
* Advanced manual EC/pH/PPM chemistry logging or charts
* Native iOS/Android app store builds
* Mandatory daily photo logging

---

## 3. System Architecture

Because Cloudflare's **"Deploy to Cloudflare"** button deploys **one Worker per button**, the monorepo compiles into a **single Cloudflare Worker** serving both the **Hono REST API** (`/api/*`) and the **Vite + React PWA** via **Cloudflare Workers Static Assets** (`assets.binding`).

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                     User's Phone / Browser (PWA)                        │
│  Vite + React + TanStack (Router, Query, Form) + i18next (BM/EN)        │
│  Service Worker (Offline Shell + Web Push Receiver)                     │
│  Client-Side Image Compressor (Canvas/WebP ≤ 1024px before upload)      │
└───────────────────┬─────────────────────────────────▲───────────────────┘
                    │ HTTPS (/api/*)                  │ Web Push (VAPID)
                    ▼                                 │
┌─────────────────────────────────────────────────────────────────────────┐
│                Single Cloudflare Worker (Hono Backend)                  │
│  • Auth Middleware (Better Auth)      • Succession Scheduler Engine     │
│  • Cron Trigger (Daily Reminders)     • GitHub Release Version Checker  │
└───┬───────────────┬───────────────┬─────────────────┬───────────────────┘
    │               │               │                 │
    ▼               ▼               ▼                 ▼
┌─────────┐   ┌──────────┐    ┌──────────┐     ┌─────────────────────────┐
│   D1    │   │    R2    │    │    KV    │     │   Cloudflare Workers AI │
│ SQLite  │   │  Bucket  │    │  Store   │     │   (Free Tier: 10K/day)  │
│ (Drizzle│   │ (Plant   │    │ • VAPID  │     │ @cf/google/             │
│  ORM)   │   │  Photos) │    │ • Release│     │ gemma-4-26b-a4b-it      │
│         │   │          │    │   Cache  │     │ (Strict JSON Output)    │
└─────────┘   └──────────┘    └──────────┘     └─────────────────────────┘
```

---

## 4. Monorepo Structure

Managed with `pnpm` workspaces for fast installs and minimal overhead.

```text
ponica/
├── .github/
│   └── workflows/
│       └── update.yml              # 1-click upstream sync (preserves wrangler.jsonc)
├── apps/
│   ├── web/                        # Vite + React + TanStack PWA
│   │   ├── public/                 # PWA icons, manifest
│   │   └── src/
│   │       ├── routes/             # TanStack Router file-based routes
│   │       ├── components/         # UI components
│   │       ├── i18n/               # locales/en.json & locales/ms.json
│   │       ├── lib/                # API client, image compressor, push registration
│   │       └── sw.ts               # Custom Service Worker (Workbox + Push handler)
│   └── worker/                     # Hono API + Cron + Static Assets entry
│       ├── src/
│       │   ├── index.ts            # Hono app + scheduled() cron handler
│       │   ├── auth.ts             # Better Auth config (D1 + Drizzle)
│       │   ├── routes/             # systems, crops, batches, logs, ai, push, updates
│       │   ├── services/           # scheduler.ts, workers-ai.ts, web-push.ts, updater.ts
│       │   └── db/
│       │       ├── schema.ts       # Drizzle D1 schema
│       │       ├── seed.ts         # Local crop presets + hydroponic methods
│       │       └── migrations/     # SQL migration files applied on deploy
│       └── wrangler.jsonc          # Single-Worker config (D1, R2, KV, AI, Assets, Cron)
├── packages/
│   └── shared/                     # Shared TypeScript types, Zod schemas, schedule math
├── docs/
│   └── setup-guide-bm-en.md        # Visual 3-minute GitHub + Cloudflare Google sign-up guide
├── package.json                    # Root scripts: dev, build, deploy
└── pnpm-workspace.yaml
```

---

## 5. Data Model (Cloudflare D1 / Drizzle ORM)

> Better Auth manages its core tables (`user`, `session`, `account`, `verification`) via the Drizzle adapter. Below are the domain tables.

### 5.1 `hydro_systems`
Represents a user's physical hydroponic setup (e.g., "Balcony Kratky Box").
* `id` (TEXT PK, UUID)
* `user_id` (TEXT FK → `user.id`)
* `name` (TEXT, e.g., "Rak Kangkung Balkoni")
* `method` (TEXT ENUM: `kratky` | `dwc` | `nft` | `wick`)
* `total_slots` (INTEGER, number of net-pot holes/channels)
* `default_ab_interval_days` (INTEGER, auto-filled by method, editable)
* `created_at` (INTEGER, Unix timestamp)

### 5.2 `crops`
Stores both built-in local presets (`is_preset = 1`, `user_id = NULL`) and user-defined custom crops.
* `id` (TEXT PK)
* `user_id` (TEXT NULLABLE FK → `user.id`)
* `name_en` (TEXT, e.g., "Water Spinach")
* `name_ms` (TEXT, e.g., "Kangkung")
* `is_preset` (INTEGER BOOLEAN: `0` | `1`)
* `germination_days` (INTEGER, e.g., `3`)
* `seedling_days` (INTEGER, e.g., `7`)
* `vegetative_days` (INTEGER, e.g., `18`) — *Total days to harvest = germination + seedling + vegetative*
* `ab_interval_days` (INTEGER, e.g., `7`)
* `notes_en` / `notes_ms` (TEXT NULLABLE)

### 5.3 `batches`
A single planting cycle occupying slots in a `hydro_system`.
* `id` (TEXT PK)
* `user_id` (TEXT FK → `user.id`)
* `system_id` (TEXT FK → `hydro_systems.id`)
* `crop_id` (TEXT FK → `crops.id`)
* `next_crop_id` (TEXT NULLABLE FK → `crops.id`) — *Crop planned for the succeeding batch*
* `slots_used` (INTEGER)
* `stage` (TEXT ENUM: `germination` | `seedling` | `vegetative` | `ready_to_harvest` | `harvested`)
* `started_at` (INTEGER, germination start timestamp)
* `transplanted_at` (INTEGER NULLABLE)
* `expected_harvest_at` (INTEGER)
* `next_germinate_at` (INTEGER NULLABLE) — *Computed by Zero-Gap Scheduler*
* `next_ab_due_at` (INTEGER NULLABLE)
* `parent_batch_id` (TEXT NULLABLE FK → `batches.id`) — *Links succession chain*
* `status` (TEXT ENUM: `active` | `completed` | `cancelled`)

### 5.4 `batch_logs`
Timeline of manual actions, AB top-ups, stage changes, and AI photo analyses.
* `id` (TEXT PK)
* `batch_id` (TEXT FK → `batches.id`)
* `user_id` (TEXT FK → `user.id`)
* `log_type` (TEXT ENUM: `stage_change` | `ab_topup` | `ai_scan` | `note` | `harvest`)
* `note` (TEXT NULLABLE)
* `photo_r2_key` (TEXT NULLABLE)
* `ai_health_status` (TEXT NULLABLE ENUM: `healthy` | `needs_attention` | `critical`)
* `ai_raw_json` (TEXT NULLABLE, full structured response from Workers AI)
* `created_at` (INTEGER)

### 5.5 `push_subscriptions`
Stores Web Push endpoints per user device.
* `id` (TEXT PK)
* `user_id` (TEXT FK → `user.id`)
* `endpoint` (TEXT UNIQUE)
* `p256dh` (TEXT)
* `auth` (TEXT)
* `locale` (TEXT ENUM: `en` | `ms`, default `ms`)
* `created_at` (INTEGER)

---

## 6. Core Feature Specifications

### 6.1 Zero-Gap Succession Scheduler
When a user creates or transplants a `batch`, Ponica computes the exact date to start germinating the replacement batch in a separate nursery tray:

```ts
// Nursery lead time required before a new seedling can move into the main system
const leadTimeDays = nextCrop.germinationDays + nextCrop.seedlingDays;

// Start germinating the next batch `leadTimeDays` before current batch harvests
const nextGerminateAt = expectedHarvestAt - (leadTimeDays * 86_400_000);
```

* **UX Behavior:**
  * Displays a visual **Overlap Timeline** showing Current Batch (Main System) alongside Next Batch (Nursery Tray).
  * When `today >= nextGerminateAt` and no child batch exists yet, the dashboard highlights a **"Start Next Germination Today"** card with a 1-tap **"Start Nursery Batch"** button (which creates the linked child batch automatically).

### 6.2 Hydroponic Method Defaults
| Method | Default AB Top-Up Interval | Beginner Guidance Focus |
|:---|:---|:---|
| **Kratky** | Every 7–10 days (check water level; keep air gap) | Never fill water all the way to the top after roots establish |
| **DWC** | Every 7 days (top up + check air pump) | Ensure continuous aeration & root color check |
| **NFT** | Every 5–7 days (check reservoir level & pump flow) | Monitor thin film flow so roots don't dry out |
| **Wick** | Every 7 days (refill reservoir) | Check wick moisture & top up diluted AB mix |

### 6.3 Built-in Local Crop Presets (Seed Data)
| Crop (EN / BM) | Germination | Seedling | Vegetative | Total Days | Default AB Reminder |
|:---|:---|:---|:---|:---|:---|
| Water Spinach / Kangkung | 2 d | 5 d | 18 d | 25 d | Every 7 days |
| Mustard Greens / Sawi | 3 d | 7 d | 20 d | 30 d | Every 7 days |
| Pak Choy / Bok Choy | 3 d | 7 d | 25 d | 35 d | Every 7 days |
| Lettuce / Salad | 3 d | 10 d | 27 d | 40 d | Every 7 days |
| Spinach / Bayam | 3 d | 7 d | 20 d | 30 d | Every 7 days |
| Mint / Pudina | 7 d | 10 d | 25 d | 42 d | Every 10 days |

### 6.4 On-Demand AI Photo Analysis & Auto-Logging
1. **Client-Side Compression:** Before upload, the PWA resizes the captured image via `<canvas>` to max **1024px** on the longest edge and encodes as **WebP/JPEG (~80% quality)** to minimize R2 storage and Workers AI Neuron consumption.
2. **Upload & Inference (`POST /api/batches/:id/ai-scan`):**
   * Worker uploads the image to **R2** (`photos/{userId}/{batchId}/{timestamp}.webp`).
   * Worker invokes **Workers AI** (`env.AI.run(MODEL_ID, ...)`), defaulting to `@cf/google/gemma-4-26b-a4b-it` (configurable via `AI_VISION_MODEL` env var).
   * Prompt requests **strict JSON** in the user's active locale (`en` or `ms`):
     ```json
     {
       "health_status": "healthy | needs_attention | critical",
       "estimated_stage": "germination | seedling | vegetative | ready_to_harvest",
       "issues_detected": ["slight yellowing on lower leaves"],
       "recommended_action": "Top up AB nutrient solution and check light exposure.",
       "summary": "Plant looks generally healthy with mild nutrient deficiency signs."
     }
     ```
   * Worker auto-inserts a `batch_logs` record (`log_type = 'ai_scan'`) with `photo_r2_key`, `ai_health_status`, and `ai_raw_json`.
   * If `estimated_stage` differs from current batch stage, the UI offers a 1-tap **"Update Stage"** confirmation chip (non-destructive).
3. **Free-Tier Limit Handling:**
   * If Workers AI returns a quota/rate-limit error (e.g., 10,000 free Neurons/day reached), the API responds with `HTTP 429` and error code `AI_DAILY_LIMIT_REACHED`.
   * The PWA shows a clear localized message:
     * **EN:** *"Daily free AI scan limit reached. Quota resets at 8:00 AM MYT (00:00 UTC). You can still log manually."*
     * **BM:** *"Had imbasan AI percuma harian telah dicapai. Kuota akan ditetapkan semula pada 8:00 pagi MYT (00:00 UTC). Anda masih boleh merekod secara manual."*

### 6.5 Web Push Notifications
* **Zero-Config VAPID Setup:** On first request to `GET /api/push/vapid-public-key`, if `VAPID_KEYS` is missing in **KV**, the Worker generates a P-256 VAPID keypair using the Web Crypto API and persists it in KV. Users never have to run CLI tools to generate VAPID keys.
* **Daily Reminder Cron:** Configured in `wrangler.jsonc` (`"crons": ["0 0 * * *"]` → **8:00 AM MYT** daily).
  * Queries D1 for active batches where:
    * `next_germinate_at <= now` (and no child batch exists) → *"Time to germinate next batch!"*
    * `next_ab_due_at <= now` → *"AB fertilizer top-up due for [Batch]"*
    * `expected_harvest_at <= now` → *"[Batch] is ready to harvest!"*
  * Sends localized Web Push payloads to all registered `push_subscriptions` for that user; automatically prunes expired (`410 Gone`) subscriptions.

---

## 7. API Surface (Hono)

All `/api/*` routes (except `/api/auth/*` and `/api/health`) require a valid **Better Auth** session cookie.

| Method | Endpoint | Purpose |
|:---|:---|:---|
| `ALL` | `/api/auth/*` | Session management; first-run owner registration only (`sign-up`), then `identify` → `set-password` for owner-provisioned members |
| `GET/POST` | `/api/users` | Owner-only household member provisioning |
| `DELETE` | `/api/users/:id` | Owner-only member removal |
| `GET` | `/api/dashboard` | Today's tasks (germinate, AB top-up, harvest), active batches, overlap timeline |
| `GET/POST` | `/api/systems` | List / create hydroponic setups |
| `PATCH/DELETE` | `/api/systems/:id` | Update / delete a setup |
| `GET/POST` | `/api/crops` | List local presets + user's custom crops; create custom crop |
| `PATCH/DELETE` | `/api/crops/:id` | Edit / delete user's custom crop |
| `GET/POST` | `/api/batches` | List batches; start a new batch (auto-calculates harvest & next-germinate dates) |
| `PATCH` | `/api/batches/:id/stage` | Advance growth stage or mark harvested |
| `POST` | `/api/batches/:id/ab-topup` | Log AB top-up and reschedule `next_ab_due_at` |
| `POST` | `/api/batches/:id/ai-scan` | Upload compressed photo to R2, run Workers AI, auto-insert `ai_scan` log |
| `GET` | `/api/batches/:id/logs` | Fetch chronological batch timeline + signed/proxied R2 photo URLs |
| `GET` | `/api/push/vapid-public-key` | Return (or auto-initialize in KV) VAPID public key |
| `POST/DELETE` | `/api/push/subscribe` | Save / remove browser PushSubscription |
| `GET` | `/api/version` | Return current `APP_VERSION` + cached latest upstream GitHub Release from KV |

---

## 8. Deployment & Self-Hosted Update Pipeline

### 8.1 `wrangler.jsonc` (Single Worker)
```jsonc
{
  "name": "ponica",
  "main": "src/index.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "assets": {
    "directory": "../web/dist",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application"
  },
  "d1_databases": [
    { "binding": "DB", "database_name": "ponica-db", "migrations_dir": "src/db/migrations" }
  ],
  "r2_buckets": [
    { "binding": "PHOTOS", "bucket_name": "ponica-photos" }
  ],
  "kv_namespaces": [
    { "binding": "KV" }
  ],
  "ai": {
    "binding": "AI"
  },
  "triggers": {
    "crons": ["0 0 * * *"]
  },
  "vars": {
    "AI_VISION_MODEL": "@cf/google/gemma-4-26b-a4b-it",
    "UPSTREAM_REPO": "<owner>/ponica"
  }
}
```

### 8.2 Deploy Script (`package.json`)
Uses the **D1 binding name (`DB`)** so migrations succeed even if the user renames their database during Cloudflare setup:
```json
{
  "scripts": {
    "build": "pnpm --filter @ponica/web build",
    "deploy": "pnpm build && pnpm --filter @ponica/worker exec wrangler d1 migrations apply DB --remote && pnpm --filter @ponica/worker exec wrangler deploy"
  }
}
```

### 8.3 Self-Hosted Update Flow (No Git CLI Required)
1. **In-App Detection (`GET /api/version`):**
   * Compares bundled `APP_VERSION` against `https://api.github.com/repos/${UPSTREAM_REPO}/releases/latest` (cached in **KV** for 24 hours).
   * If a newer tag exists, displays an **"Update Available"** banner with changelog notes and a link to the user's GitHub Actions tab.
2. **1-Click Updater (`.github/workflows/update.yml`):**
   * Triggered via `workflow_dispatch` ("Run workflow" button in GitHub UI).
   * Fetches upstream `main` / latest tag and merges into the user's `main` branch while **explicitly preserving `apps/worker/wrangler.jsonc`** (so the user's Cloudflare D1/R2/KV resource IDs are never overwritten).
   * Pushing to `main` automatically triggers **Cloudflare Workers Builds**, which runs `pnpm deploy` (rebuilding the PWA, applying new D1 migrations, and redeploying the Worker).

---

## 9. Security & Cost Guardrails

* **Zero Surprise Billing:** Runs entirely on Cloudflare's Free Tier (Workers, D1, R2, KV, Workers AI 10K Neurons/day). Workers AI free tier hard-stops with an error rather than billing overages.
* **Registration model (as built):** there is no public registration. A fresh instance lets the first
  visitor create the owner account; every later account is provisioned by the owner in Settings and
  completes a first-login password setup. Household members share the owner's garden data.
* **Photo Access Control:** R2 bucket is private (no public URL); photos are served through an authenticated Hono route (`GET /api/photos/:key`) that verifies `batch.user_id === session.user.id`.

---

## 10. Suggested v1 Implementation Milestones

1. **Milestone 1 — Monorepo & One-Click Deploy Skeleton:** Set up `pnpm` monorepo, Hono + Workers Static Assets, Drizzle D1 migrations, Better Auth, and verify the **"Deploy to Cloudflare"** button + `update.yml` workflow end-to-end.
2. **Milestone 2 — Core Hydroponic Tracker & Zero-Gap Scheduler:** Implement hydroponic methods, local crop presets + custom crops, batch lifecycle, stage & AB top-up logging, and the overlap timeline UI (BM + EN).
3. **Milestone 3 — Web Push Reminders:** Implement auto-generated VAPID keys in KV, PWA Service Worker push subscription UI, and the daily Cloudflare Cron trigger.
4. **Milestone 4 — AI Photo Health Scanner:** Implement client-side image compression, R2 upload, Workers AI structured JSON analysis, auto-logging, and `429` daily-limit handling.
5. **Milestone 5 — Polish & Docs:** Add the In-App Update Banner, offline PWA caching polish, and the visual 3-minute BM/EN Google-signup setup guide in the README.
