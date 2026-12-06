# Ponica design system

**Status: implemented in v1.0.0 — as-built contract.** Written 6 December 2026 against
[`docs/technical-spec.md`](technical-spec.md); the shipped app now follows this document. Known intentional
deviations are listed in §13 and in [`implementation-notes.md`](implementation-notes.md). When code and this
document disagree, fix the document. Runtime evidence: [`qa-report.md`](qa-report.md).

Related: [`docs/technical-spec.md`](technical-spec.md) (product and stack), and the Finora
[`design-system.md`](../../finora/docs/design-system.md) whose structure and quality bar this contract
deliberately borrows. Ponica is not a reskin of Finora: the discipline is shared, the identity is not.

---

## 1. Product context and design language

Ponica is a **bilingual (Bahasa Melayu + English) PWA for Malaysian beginner hydroponic hobbyists**. It does
two jobs: keep a simple, honest log of what each batch needs (water, AB nutrient, stage, harvest), and remove
the idle gap between one harvest and the next planting with a **Zero-Gap Succession Scheduler**. It is
self-hosted, single-owner, offline-capable, and runs inside the user's own Cloudflare account.

The interface is a **greenhouse console**: a calm, practical bench instrument for a small home system, not a
farming game and not a generic settings app. It should feel like a laminated workbench card that happens to be
alive: clear about today, honest about what is due, and quiet when nothing needs doing.

| Source | What the design takes |
|---|---|
| Small-farm / horticulture tools | task-first hierarchy, method-specific guidance, stage and slot language, seasonal dates, no fake precision |
| Consumer habit apps (water, sleep, plants) | one obvious "today" action, gentle streaks without gamification, large touch targets |
| Finora (Fiskal) design system | token discipline, component contract, 44 px/AA/state-not-colour bar, bilingual content rules, design-QA harness |
| Apple HIG / Material | bottom navigation + sheets, safe areas, inline validation, focus management, platform motion |
| WCAG 2.2 AA | contrast, focus, semantics, text-not-colour-only state, reduced motion |

**Direction in one sentence:** a warm-paper, deep-green **greenhouse console** — one living accent, real
dates and slots, a signature overlap timeline, and nothing on screen that does not help the grower decide
what to do today.

### Non-negotiables

- **Mobile-first, 375 px baseline**, verified at 320/375/390/430/768/1024/1440 px.
- **BM primary, EN switchable.** Same information, same layout; no truncated English. Agronomy terms follow
  the glossary in §9; no invented yields, pH/EC numbers, or medical claims.
- **One accent:** leaf green = action, growth, selection, "on track". Amber = due/attention. Red = overdue,
  critical, destructive. Blue = water only. Crop/method tints are identity, never state.
- **No decorative slop:** no emoji as icons, no stock photography, no glassmorphism, no glow blobs, no
  rainbow gradients, no bouncy springs, no confetti. The only gradient is the deep-green identity surface.
- **Every number is real:** dates from the scheduler, slot counts from the system, health status from the
  stored AI result. Never fabricate a harvest date or a diagnosis.
- **Two themes:** light primary; dark follows the OS by default, with an explicit override in Settings
  (System / Light / Dark) exactly like Finora.
- **The app is a log, not an oracle.** AI output is labelled as a suggestion; method guidance cites the
  selected method, not a generic tip.

---

## 2. Brand and voice

### 2.1 The mark — "the slot and the sprout" (concept)

A **2×2 net-pot slot grid** with one slot occupied by a single rising leaf, drawn on a 64-unit grid:
three empty circles (open outlines) and one filled circle from which a two-leaf sprout grows. It reads as
hydroponics (net pots/slots) and as a beginning (one plant), and it scales to a favicon without detail loss.

- Tile carries the colour; the mark is `currentColor`. Never recolour the leaf separately from the tile.
- Primary lockup: mark in a 32 px rounded-square tile + wordmark `ponica` in the display face, lowercase,
  with the dot of the `i` left as a normal tittle (no leaf substitution).
- Do not put the mark on a photo, in a gradient, or inside another shape.
- The mark is implemented once as SVG (`apps/web/public/icons/brand-mark.svg`); favicon and PWA icons are
  generated from it by `scripts/generate-icons.mjs`. Never hand-edit raster assets.
- **UI icons are [Tabler Icons](https://tabler.io/icons)**, wrapped in one adapter
  (`apps/web/src/components/ui/icons.tsx`, 20 px default, 1.75 stroke, `currentColor`, always
  `aria-hidden`). Swap the library in that file only. The brand mark, crop glyphs (`CropIcon`) and
  hydroponic method glyphs (`MethodIcon`) are identity drawings, not UI icons, and stay hand-drawn.

### 2.2 Voice

Practical, calm, specific. Speak like an experienced grower helping a neighbour, not a brand.

- **Do:** "Tambah 1 L larutan AB. Jaga paras air 2 cm di bawah bakul." / "Top up 1 L AB solution. Keep the
  water 2 cm below the net pot."
- **Don't:** "Your plant is thirsty! 💧", "Boost your yield 300%", "AI-powered growth hacking".
- **Never invent agronomy.** If the method table does not say it, the UI does not say it. AI text is a
  suggestion with the model's caveat, not a prescription.
- Sentence case, no exclamation marks, no emoji in product copy. Numbers with units and a space: `1.5 L`,
  `7 hari`, `1024 px`.
- Errors say what happened and what to do next, in the same language as the UI.

---

## 3. Colour system

All colour comes from roles in `tokens.css`. **Never hard-code a hex in a component.** The values below are
the proposed palette; run the contrast audit (§10) before shipping and adjust tokens, never components.

### 3.1 Light (primary)

| Role | Value | Use |
|---|---|---|
| `--canvas` / `--canvas-2` | `#F4F6EF` / `#E9EEE1` | app background / recessed wells |
| `--surface` / `-2` / `-3` | `#FFFFFF` / `#F1F4EA` / `#E4EADD` | cards, sheets / inset rows, chips / pressed, tracks |
| `--line` / `--line-strong` | `#D9E0CF` / `#C3CDB8` | hairlines / input borders |
| `--text` / `--text-2` / `--text-3` | `#101A12` / `#4C5A4A` / `#646F60` | primary / secondary / tertiary |
| `--ink` / `--ink-2` | `#0E1F14` / `#17301E` | sidebar, hero floor / raised block inside ink |
| `--hero-surface` | `linear-gradient(160deg, #17351F, #0E2416 55%, #0A1A10)` | dashboard hero / ink cards |
| `--leaf` / `--leaf-strong` / `--leaf-soft` / `--leaf-bright` | `#2F7D4F` / `#1F5C39` / `#E3F1E6` / `#6FD695` | action, growth, selection / pressed / tint / on-ink |
| `--sun` / `--sun-soft` | `#8A5200` / `#FBF0D8` | due today, attention, near limit |
| `--alert` / `--alert-soft` | `#A93226` / `#FBEAE6` | overdue, critical, destructive |
| `--water` / `--water-soft` | `#2C5F86` / `#E5EFF7` | water level, reservoir, method DWC/NFT identity |
| `--focus` / `--scrim` | `#2F7D4F` / `rgba(8,16,10,.55)` | focus ring / sheet backdrop |
| `--tone-{leaf,water,sun,clay,sky,plum,slate}-{bg,fg}` | 7 tint pairs | crop and method identity tiles only |

### 3.2 Dark (neutral green-black ladder)

| Role | Value | Note |
|---|---|---|
| `--canvas` / `--canvas-2` | `#0A0E0B` / `#060907` | base / recessed |
| `--surface` / `-2` / `-3` | `#131A14` / `#1A231B` / `#222D23` | cards / inset / pressed |
| `--line` / `--line-strong` | `#2B362C` / `#3A473B` | hairline / strong |
| `--text` / `--text-2` / `--text-3` | `#F2F6EF` / `#B6C2B2` / `#8E9C8A` | primary / secondary / tertiary |
| `--ink` / `--ink-2` | `#050805` / `#0F1710` | sidebar / raised |
| `--hero-surface` | `linear-gradient(160deg, #101B12, #0B140D 55%, #070D08)` | neutral hero |
| `--leaf` / `--leaf-strong` / `--leaf-soft` | `#5FD08A` / `#7BE0A2` / `rgba(95,208,138,.14)` | brightened accent |
| `--sun` / `--alert` / `--water` | `#E9B25F` / `#F08A7C` / `#8CB8DD` | same semantic roles |
| `--focus` / `--scrim` | `#5FD08A` / `rgba(0,0,0,.68)` | focus / backdrop |

Light and dark semantics are identical. `color-scheme` is set per resolved theme; `theme-color` follows the
top bar; the manifest keeps a stable brand `theme_color` for install/splash only.

### 3.3 Colour rules

- **One accent.** Leaf green is the only action/progress/selection/positive colour. Amber/red are state.
  Blue is water. Crop/method tints are identity only and never appear on a button or a status badge.
- **State is always text + colour.** Canonical labels: `Aman`, `Hari ini`, `Lewat`, `Selesai`, `Perlu
  tindakan`, `Kritikal`, `Aktif`, `Draf`. A coloured dot alone is never the signal.
- **No red for a late watering** unless the action is actually overdue; amber is "due today", red is
  "missed/overdue by at least a day" or AI `critical`.
- **Stage is not a rainbow.** The five stages share one accent and a neutral track; only the current node
  and completed nodes differ by fill, with the stage name always printed.
- **Crop identity** uses `CropIcon` + `.icon-tile.tone-*`: leafy greens → leaf, fruiting → sun, herbs →
  sky, roots → clay, custom → slate. The same crop keeps the same icon and tint everywhere.

---

## 4. Typography

One family: **Manrope** (variable, self-hosted woff2, offline, no CDN). Fallback `ui-sans-serif, system-ui`.
`ui-monospace` only for machine strings: batch ids, R2 keys, API/version labels.

| Token | Size / leading | Use |
|---|---|---|
| `--text-display` | `clamp(2.25rem, 6vw, 3rem)` / 1.04, 750, `-0.03em` | one hero figure only: the Zero-Gap day count on Hari Ini |
| `--text-title` | 28 / 1.15, 750 | page `h1` |
| `--text-h2` / `--text-h3` | 22 / 1.25, 650 · 17 / 1.35, 600 | section headings · card titles, batch names |
| `--text-body` / `--text-sm` | 15 / 1.55, 400 · 13 / 1.45 | body, row titles · meta, labels |
| `--text-btn` | **14 / 1.25, 600** | every button label, all sizes |
| `--text-field` | **16 / 1.5** on touch, 15 / 1.5 desktop | every input/placeholder; 16 px prevents iOS zoom |
| `--text-xs` / `--text-2xs` | 12 / 1.4 · 11 / 1.35, 650 | secondary meta, badges · method chips, tab labels |

Rules:

- `font-variant-numeric: tabular-nums` on the document; dates, counts and slot numbers align.
- Max four sizes visible per screen region. Fluid roles are the contract, not a pixel set.
- One button size (14 px); `--sm/--lg` change height/padding, never the label size.
- One field size (16 px on touch). Do not disable zoom; do not use `maximum-scale`.
- Measure contrast at the rendered weight/size, not only at 400.

---

## 5. Space, radius, elevation, motion

| Foundation | Values |
|---|---|
| Spacing | 4 px grid: 4 / 8 / 12 / 16 / 20 / 24 / 28 / 32 / 40 / 48 / 64 (`--space-*`, `--section-gap`, `--gutter`) |
| Radii | `--r-xs` 8 · `--r-sm` 10 (controls) · `--r-md` 12 (inputs, tiles) · `--r-lg` 16 (notes, empty) · `--r-xl` 20 (cards) · `--r-2xl` 24 (hero, sheet top) · `--r-pill` |
| Elevation | `--shadow-sm` cards · `--shadow-md` hero/raised · `--shadow-lg` dialogs · `--shadow-sheet` sheets · `--shadow-float` mobile quick-add. Green-tinted near-black, never pure grey; no other shadows |
| Motion | `--ease-out` 120 / 180 / 280 ms. Hover only inside `(hover: hover) and (pointer: fine)`. Press feedback on pointer-down: 100–160 ms, `scale(.97–.985)` or surface shift, on every control (tabs, segments, switches, chips, rows, buttons). Stage advance = 180 ms fill; timeline draw = 280 ms once. Page enter = 180 ms fade + 4 px rise. Bottom sheet = iOS curve `cubic-bezier(.32,.72,0,1)` 340 ms in, spring-ish snap-back 260 ms, and it can be dragged/dismissed by its handle on mobile. Tab bar re-tap scrolls the active screen to the top. Top bar gains elevation only once content scrolls beneath it. Haptics on toast commit only where the platform supports it. Under `prefers-reduced-motion: reduce` all spatial motion (slides, rises, springs, scale) is removed and transitions collapse; only opacity cross-fades ≤200 ms remain so state changes stay legible. |
| Layout | Mobile `<56rem`: 56 px top bar + 64 px bottom bar (5 slots: Hari Ini, Sistem, + Rekod, Tanam, Tetapan). Desktop `≥56rem`: 264 px sidebar, no bottom bar. Page max 76rem; dashboard 2-column at `≥75rem`. `--tap: 44px`, safe areas, breakpoints 22/30/44/48/56/75rem |

Motion is functional: it shows where a sheet came from, that a stage moved, or that a timeline is being
drawn. It never celebrates a harvest with confetti and never bounces a button.

---

## 6. Layout and shell

```jsx
<div className="app">
  <a className="skip-link" href="#main">Langkau ke kandungan</a>
  <aside className="site-nav" aria-label="Navigasi utama">…</aside>
  <div className="app-main">
    <header className="topbar">…</header>
    <main id="main" className="page-wrap" tabIndex={-1}>
      <div className="page">
        <header className="page-head">…</header>
        {/* one screen, one h1 */}
      </div>
    </main>
    <nav className="tabbar" aria-label="Navigasi utama">…</nav>
  </div>
</div>
```

- **Mobile top bar:** brand mark + current page name, optional system switcher chip, notification bell with
  an unread dot **only when a reminder is pending**. No hamburger; navigation is the bottom bar.
- **Mobile bottom bar:** `Hari Ini`, `Sistem`, centred raised `+ Rekod` (44 px+), `Tanam`, `Tetapan`.
  `+ Rekod` opens a quick-action sheet: *Batch baharu*, *Top-up AB*, *Imbas AI*, *Nota*. It is not a
  navigation tab.
- **Desktop sidebar:** brand, primary `+ Rekod` CTA, nav (Hari Ini, Sistem, Tanam, Log, Tetapan), a small
  "Hari ini" summary (due count, next harvest), privacy line ("Data dalam akaun Cloudflare anda").
- **Page head:** `page-back` (detail), `page-title`, `page-sub` (one line of real context), optional
  trailing action. One `h1` per screen.
- Content gutters: 16 px mobile, 24 px tablet, 32 px desktop. Bottom padding always includes
  `env(safe-area-inset-bottom)` + tab bar height on mobile.
- No horizontal scrolling at any width; no nested vertical scrollers except the sheet body.
- Empty states are first-class: icon tile, one sentence, one action. Never a blank card.

---

## 7. Component contract

The shell owns `system.css`; views own their scoped file prefixed by the view root. Do not restyle shared
primitives from a view. Everything below is a class/behaviour contract, not a component library.

| Group | Contract |
|---|---|
| Cards/sections | `.section > .section-head (.section-title/.section-meta/.section-action)` + `.card` with `.card-head`, `.card-body(--flush)`, `.card-foot`; `.card--ink` = deep-green instrument surface; `.list--divided` for lists |
| Rows | `.row` = icon tile + `.row-text` (`.row-title`/`.row-sub`) + `.row-figure` (`.row-value`/`.row-note`) + `.row-chevron`; `--bare` = 3 columns; `.row-metric` adds `.progress` under `.row-metric-top`; `.pair` = static label/value |
| Status | `.badge` + `.is-ok/.is-warn/.is-danger/.is-info/.is-neutral`, optional `.badge--dot`; text mandatory. Canonical labels: `Aman`, `Hari ini`, `Lewat`, `Selesai`, `Perlu tindakan`, `Kritikal`, `Aktif`, `Draf` |
| Buttons | `.btn` + `.btn--primary/.btn--secondary/.btn--ghost/.btn--danger` and `--sm/--lg/--block`; `.icon-btn` 44 px; `.text-link` inline; `.section-action` "Semua →" |
| Forms | `.field > .field-label/.field-hint/.field-error`, `.input`, `.textarea`, `.select-wrap > .select`, `.stepper` (number with −/+ 44 px), `.segmented > .segment(.is-active)`, `.check-row` > `.check-box`, `.switch` > `.switch-track`, date field with a visible calendar affordance |
| Sheets | `.sheet` (grabber, backdrop) → `.sheet-head`, `.sheet-body` (the only nested scroller), `.sheet-foot` (sticky primary). Mobile bottom sheet; desktop centred dialog ≤40rem. Focus trap, Escape, focus restore, scroll lock, reduced motion → no slide |
| Feedback | `.note` + `--warn/--danger/--info/--leaf/--inset` > `.note-icon + .note-body`; `.toast-region > .toast`; `.empty`; `.disclosure`; `.stat`/`.stat-grid`; `.chip`; `.avatar`; `.table-wrap` (desktop only) |
| PWA | `.update-banner` (top, in-flow, one primary "Muat semula" + dismiss); `.push-prompt` (explains value before the browser permission); `.offline-banner` ("Luar talian — log disimpan pada peranti") |
| Auth (Masuk) | `.auth-screen` (canvas, safe-area padded, one centred card) > `.auth-card` with `.auth-brand-row` (mark + wordmark + BM/EN segmented), `.auth-title`/`.auth-sub`, `.auth-identity` row (email + "tukar e-mel"), `.auth-steps` (first-run owner registration rows with icon tiles), `.auth-form`, `.auth-control` (icon-led input) + `.auth-reveal` (44 px password reveal), one primary submit, `.auth-privacy` footnote (shield + self-hosted line). Reference: Finora auth screen; identity stays Ponica. |

### 7.1 Product components

| Component | Rules |
|---|---|
| `TaskCard` | One action: e.g. "Semai Kangkung hari ini", "Top-up AB — Sistem Balkoni", "Tuai Sawi". Shows the due date relative to today, the batch/system, and a single primary action. Overdue uses `.is-danger` + text `Lewat`, not red text alone |
| `BatchRow` | Crop icon + crop name + method chip + `slot n/m` + stage + next due. One line of meta, one figure on the right (days to harvest or due date). Tapping opens Batch detail |
| `MethodChip` | Four methods: `Kratky`, `DWC`, `NFT`, `Wick`, each with a 16 px line icon (still water, bubbles, channel, wick). Identity tint, never state |
| `StageStepper` | Five stages: `Semai → Anak benih → Vegetatif → Sedia tuai → Tuai`. Current node filled leaf, completed nodes leaf-soft with a check, future nodes neutral. Each node prints its short label; the current stage also prints its date. No colour-only stage |
| `OverlapTimeline` | **Signature.** Two lanes — `Sistem` (current batch) and `Semaian` (next batch) — on a shared date axis with a today marker. Bars show planted → harvest; a vertical connector shows transplant. Labels are real dates and crop names. Mobile: no horizontal scrolling inside the card; show a 30-day window and a "Lihat penuh" sheet for the full chain. `aria-hidden` chart + a text summary of the same dates |
| `SlotGrid` | A system's net-pot holes: occupied (leaf tint, crop initial), empty (dashed outline), selected (focus ring). Tap an empty slot to start a batch there. 44 px per hole minimum; wrap on narrow screens |
| `ABDueRow` | "Larutan AB" + last top-up date + next due + a single `Top-up` action. When overdue, the row moves to Today's tasks |
| `HealthBadge` | `Sihat`, `Perlu perhatian`, `Kritikal` — AI result only, with text and icon. Never "Sehat" (Indonesian) and never a bare colour |
| `ScanResultCard` | Photo thumbnail (compressed), health badge, `Isu dikesan` list, `Cadangan tindakan`, `Anggaran peringkat`. If the estimated stage differs from the batch, show a non-destructive `Kemas kini peringkat` chip; never auto-advance. Footnote: "Cadangan AI, bukan diagnosis." |
| `LogTimeline` | Chronological log: stage change, AB top-up, AI scan, note, harvest. Each entry has a type icon, time, and one line; AI entries show the health badge. Group by day on long lists |
| `CropTile` | Preset crop with local names (`Kangkung` / `Water Spinach`), total days and AB interval. Custom crops use the same tile with a `Tersuai` chip |
| `PushPrompt` | A card that explains the three reminders before the browser prompt: "Peringatan semai, AB dan tuai — hanya bila perlu." Buttons: `Hidupkan peringatan`, `Bukan sekarang`. Never trigger the browser prompt on first load |
| `UpdateBanner` | Top in-flow banner: "Versi baharu tersedia" + `Muat semula` + dismiss; explains that the page will reload. No modal |

---

## 8. Screens and states

### 8.1 Hari Ini — dashboard

Order: (1) **greeting + date**, not a hero number; (2) **"Perlu tindakan hari ini"** — up to three
`TaskCard`s (semai, AB, tuai), overdue first, with a quiet "Tiada tindakan hari ini" state and a single
"Lihat semua sistem" link; (3) **Zero-Gap hero** — deep-green card showing the next germination date,
days remaining, the overlap timeline preview and one primary `Mulakan semaian` when due; (4) **Batch aktif**
— 2–4 `BatchRow`s with stage and next due; (5) **Aktiviti terkini** — 3 latest logs; (6) a footer note
linking to the method guidance, not a legal disclaimer. Mobile one column; `≥75rem` two columns
(tasks/timeline left; batches/activity right).

Empty first run: "Belum ada sistem" + `Cipta sistem pertama` + a one-sentence explanation of a slot; no
fake demo data in production.

### 8.2 Sistem — list and detail

List: cards/rows with system name, method chip, `slots used/total`, next due, and a small `SlotGrid`
preview. Primary `Sistem baharu`. Empty state explains Kratky/DWC/NFT/Wick in one line each, linking to the
method guide.

Detail: header with name + method chip + edit; `SlotGrid`; active batches in that system; method guidance
card (from the spec table, not invented); next AB due; "Tambah batch" primary; delete system with an inline
confirm that names the batches it will affect.

### 8.3 Batch detail

Header: crop name + method + system + `slot n/m`; stage stepper directly under it; dates block (semai,
pindah tanam, jangkaan tuai, next germinate, next AB); overlap timeline if a next crop is linked; log
timeline; sticky footer `Top-up AB` + `Imbas AI`; overflow menu for `Tukar peringkat`, `Tuai`, `Batal`.
Harvest asks for confirmation and shows what it unlocks (slot free, next germination date).

### 8.4 Tambah batch

A three-step sheet: **Sistem & slot** (method preselected, slot picker) → **Tanaman** (preset grid, custom
crop) → **Tarikh** (semai today or a past date, review computed harvest and next germination). The review
shows the zero-gap consequence before saving: "Semaian seterusnya: 12 Jan 2027". No hidden calculations.
Validation inline; a date in the past is allowed only with a clear note that the stage will start at
`Semai`.

### 8.5 Imbas AI

Entry from Batch detail or `+ Rekod`. States: permission/upload → compressed preview (`≤1024 px`, WebP/JPEG
~80%) → `Menganalisis…` (progress, cancel) → result `ScanResultCard` → save to log. Failure states: no
camera permission (upload fallback), offline (queue the photo or explain), daily limit.

Daily-limit copy is fixed by the spec:
- **EN:** "Daily free AI scan limit reached. Quota resets at 8:00 AM MYT (00:00 UTC). You can still log
  manually."
- **BM:** "Had imbasan AI percuma harian telah dicapai. Kuota akan ditetapkan semula pada 8:00 pagi MYT
  (00:00 UTC). Anda masih boleh merekod secara manual."

### 8.6 Tanam — crops and batches

Tabs or segmented: `Batch` / `Tanaman`. Batch list is a filterable ledger (Aktif, Sedia tuai, Selesai);
crop list shows presets and custom crops with total days and AB interval. Custom crop form: BM/EN names,
germination/seedling/vegetative days, AB interval; validation that the total is positive and ≤ a sane cap
(e.g. 365 days) with a plain error.

### 8.7 Tetapan

Cards: **Bahasa** (BM/EN segmented, instant, persisted), **Paparan** (System/Light/Dark; same behaviour as
Finora), **Peringatan** (push permission state, test notification, per-type switches for semai/AB/tuai),
**Sistem** (manage systems), **Pengguna** (owner-only: household member list with role/status, add a
member by e-mail + optional name, remove a member with inline confirm; members see their own account
row and a note that the owner manages users), **Data** (delete account with inline confirm), **Perihal**
(version, update check, self-hosted note), and the **Log keluar** destructive row at the very bottom.

### 8.8 Login and first run

Better Auth flow: email + password, first registered account becomes owner, sign-ups can be disabled after
that. BM primary, EN switch. First run explains the three-step setup in one sentence and shows the
one-click deploy origin. No social login in v1. Errors are inline and specific (wrong password, locked
sign-ups, rate limit with a retry time).

### 8.9 Update available

An in-flow `.update-banner` at the top of every signed-in screen when `/api/version` reports a newer release.
One primary `Muat semula`, one dismiss. It never blocks the current task and never auto-reloads mid-form.

---

## 9. Content and bilingual rules

- **BM is the source of truth; EN is a complete mirror.** No mixed sentences, no English labels inside BM
  screens. The language switch applies instantly and persists (`ponica.lang`); `<html lang>` follows.
- **Glossary (use consistently):**

| BM | EN | Note |
|---|---|---|
| Sistem | System | the physical setup |
| Slot | Slot | net-pot hole/channel position |
| Batch | Batch | one planting cycle; keep "batch" in BM (accepted) |
| Semai | Germinate / sow | start in nursery |
| Anak benih | Seedling | stage |
| Vegetatif | Vegetative | stage |
| Sedia tuai | Ready to harvest | stage |
| Tuai | Harvest | stage/action |
| Larutan AB | AB solution | nutrient |
| Top-up AB | AB top-up | action |
| Jadual berturutan | Succession schedule | zero-gap chain |
| Ruang semaian | Nursery | tray/area |
| Pindah tanam | Transplant | action |

- Dates: `12 Jan 2027` (BM) / `12 Jan 2027` (EN); relative labels `Hari ini`, `Esok`, `3 hari lagi`,
  `Lewat 2 hari`. Always pair a relative label with the absolute date on detail screens.
- Units: `L`, `ml`, `cm`, `hari` (BM) / `days` (EN); a space between number and unit. Never mix `hari` and
  `days` in one sentence.
- Notifications: one sentence + one action, no exclamation. Examples:
  - `Semai Kangkung hari ini untuk sambung batch C4.` / `Sow Kangkung today to follow batch C4.`
  - `Top-up AB untuk Sistem Balkoni (lewat 1 hari).` / `AB top-up for Balcony System (1 day overdue).`
  - `Sawi di Sistem Balkoni sedia untuk dituai.` / `Sawi in Balcony System is ready to harvest.`
- AI copy: `Cadangan AI, bukan diagnosis.` / `AI suggestion, not a diagnosis.` Always show the model's
  `recommended_action` and `issues_detected`; never hide uncertainty behind a single score.

---

## 10. Accessibility and quality bar

- **44×44 CSS px** minimum for every interactive target, measured by effective hit area.
- **WCAG 2.2 AA** in both themes (normal ≥4.5:1, large ≥3:1), measured by compositing over the effective
  background. Disabled and gradient-backed text are exempt but never counted as passes.
- **Visible `:focus-visible`** (`outline: 2px solid var(--focus); offset: 2px`) on every focusable; every
  icon-only button has an `aria-label`; every field has a label and errors use `aria-invalid` + text.
- **State never by colour alone:** stage nodes print names; task states print `Aman/Hari ini/Lewat`; the
  timeline has a text summary; charts are `aria-hidden` with an equivalent sentence.
- **Semantics:** landmarks, skip link, one `h1` per screen, ordered headings, labelled controls, unique ids,
  `alt` on meaningful images, valid aria references.
- **No horizontal overflow at 320–1440**; no nested vertical scrolling except the sheet body; nothing is
  hidden behind `overflow: clip` without an accessible alternative.
- **Reduced motion / transparency / increased contrast** are handled; motion is functional only. Under `reduce`, transform-based animation is forbidden (sheets fade in place, pages cross-fade ≤200 ms, no slide/rise/bounce/scale), while short opacity fades are allowed so state changes remain perceivable.
- **Text zoom 200%** without loss of content or horizontal scroll; inputs remain usable.
- **Keyboard:** every flow can be completed without a pointer, including the stage stepper, slot picker,
  date fields, AI scan upload and sheet close.
- **Console-clean:** 0 `console.error`, 0 page exceptions, 0 failed requests per audited state (dev-asset
  aborts excluded).
- **PWA/iOS:** `viewport-fit=cover`, safe areas, `100dvh`, light/dark `theme-color`, standalone manifest,
  `lang` follows the switch, 16 px touch fields, transparent tap highlight, `touch-action: manipulation`,
  reduced-motion handling, install screenshots at 390×844 and 1440×900.
- **Bilingual completeness:** every key exists in BM and EN; no fallback to BM inside the EN UI; no
  truncated English. The QA harness fails on a missing key.

---

## 11. Performance and offline

Budgets (initial-load, mobile 4G):

| Budget | Target |
|---|---|
| Initial JS | ≤ 200 KB gzip (route-split Settings/Crops/AI where possible) |
| CSS | ≤ 50 KB gzip |
| Fonts | ≤ 100 KB total (one variable woff2) |
| Above-the-fold images | ≤ 200 KB each; AI photos ≤ 1024 px, WebP/JPEG ~80% |
| Precache | ≤ 1.5 MB; do not precache the AI/PDF heavy chunks |
| API p95 (same-region) | ≤ 300 ms; dashboard ≤ 500 ms |
| LCP | ≤ 2.5 s on a mid-range Android over 4G |

Rules: hashed `/assets/*` are immutable for a year; `index.html`, `sw.js`, `version.json` revalidate. The
service worker precaches the shell and the last dashboard snapshot; queue log writes offline and sync on
reconnect, with a visible `Luar talian` banner. Never block a log behind the network. Compress photos on the
client before upload.

---

## 12. Design QA harness

Build the harness before the second screen; the contract is only real if it is measured.

**State matrix** (per run, 320/375/390/430/768/1024/1440, light + dark):
Hari Ini (empty, tasks, zero-gap due), Sistem (empty, list, detail, slot grid), Batch detail (active,
ready, harvested), Tambah batch (each step, error), Imbas AI (upload, analysing, result, limit, offline),
Tanam (batches, crops, custom crop), Tetapan (language, notifications, delete confirm), Login (email,
password, locked), Update banner.

**Flow proofs:** create system → add batch → stage advance → AB top-up → zero-gap "start nursery" →
AI scan → log appears → harvest; language switch mid-flow; push opt-in and test notification; offline log
then sync; update banner dismiss/reload.

**Automated audits:** effective 44 px targets; WCAG AA contrast; focus visibility and trap escapes;
semantics/labels/ids/aria; horizontal overflow and escaped elements; nested scrollers; console errors and
failed requests; PWA/iOS static checks; bilingual key completeness; slop scan (raw hex/rgb outside tokens,
gradients outside the hero, `backdrop-filter` outside the sheet/toast, emoji, pure-black shadows, literal
radii ≥24 px, `!important` outside reduced-motion).

**Visual evidence:** store before/after PNGs and audit JSON outside git (e.g. `scripts/design/artifacts/`),
regenerate on demand; never hand-edit a screenshot. A state that fails its render assertion is a failure,
not a screenshot.

---

## 13. Known limits and open questions (status at v1.0.0)

1. **No physical-device test yet.** Safe areas, `100dvh`, keyboard insets, date pickers and rubber-band scroll
   must still be verified on an iPhone and a mid-range Android. The automated harness covers emulated Chrome
   (320–1440 px, light/dark) and is the shipped evidence; see [`qa-report.md`](qa-report.md).
2. **Brand mark is implemented.** The slot-and-sprout SVG exists (`apps/web/public/icons/brand-mark.svg`) and
   the favicon/PWA icons are generated from it by `scripts/generate-icons.mjs`; there is no placeholder glyph.
3. **Font licensing/asset is resolved.** Manrope is self-hosted from the SIL OFL `@fontsource-variable/manrope`
   package (no CDN, works offline); the system stack remains the fallback.
4. **Default language is confirmed BM**, with EN a complete mirror; the choice is per user, persisted
   server-side (`user_settings.language`) and locally (`ponica.lang`), and `<html lang>` follows it.
5. **Tab IA is implemented as contracted** (`Hari Ini`, `Sistem`, `+ Rekod`, `Tanam`, `Tetapan`); it is still
   worth testing the labels with two beginner growers in a real-device round.
6. **AI confidence is not shown.** Only health status, detected issues, recommended action, estimated stage and
   the "Cadangan AI, bukan diagnosis" footnote are rendered.
7. **Push permission timing is implemented**: the `PushPrompt` appears on Hari Ini only after the first batch
   exists, never on first load, and is dismissible.
8. **Dark theme follows the OS by default**, with the explicit System/Light/Dark override in Tetapan.
9. **No yield/EC/pH claims.** Out of scope for v1 and absent from the implemented UI and copy.
10. **One intentional layout addition:** pages with a sticky action footer (Batch detail) clear the raised
    `+ Rekod` FAB so the two controls never overlap (`.sticky-foot` mobile padding).
11. **Invite-only household model:** registration exists only for the first (owner) account. The owner
    provisions household members from Tetapan → Pengguna; members set their own password on first
    sign-in and share the owner's garden data. Invitations are conveyed out-of-band (no e-mail
    delivery). The `identify` step necessarily reveals whether an e-mail is provisioned on this
    self-hosted instance; that is an accepted trade-off, rate-limited (10/5 min per IP+e-mail).
12. **Native interaction layer is implemented:** pointer-tracked bottom sheet (1:1 drag, velocity dismissal,
    rubber-banded overshoot, keyboard-inset aware, background scroll locked), in-app photo lightbox instead
    of a new browser tab, route enter transition, scroll-to-top on tab re-tap, top-bar scroll edge effect,
    iOS standalone status-bar meta sync, and best-effort haptics. Hardware-only items (safe areas, keyboard,
    rubber-banding, installed status bar) still need an iPhone/Android pass.

---

## 14. Token appendix

```css
:root {
  color-scheme: light;

  /* surfaces */
  --canvas: #f4f6ef;
  --canvas-2: #e9eee1;
  --surface: #ffffff;
  --surface-2: #f1f4ea;
  --surface-3: #e4eadd;
  --line: #d9e0cf;
  --line-strong: #c3cdb8;

  /* text */
  --text: #101a12;
  --text-2: #4c5a4a;
  --text-3: #646F60;

  /* identity */
  --ink: #0e1f14;
  --ink-2: #17301e;
  --hero-surface: linear-gradient(160deg, #17351f, #0e2416 55%, #0a1a10);

  /* accent + state */
  --leaf: #2f7d4f;
  --leaf-strong: #1f5c39;
  --leaf-soft: #e3f1e6;
  --leaf-bright: #6fd695;
  --sun: #8a5200;
  --sun-soft: #fbf0d8;
  --alert: #a93226;
  --alert-soft: #fbeae6;
  --water: #2c5f86;
  --water-soft: #e5eff7;

  /* crop/method identity tints (never state) */
  --tone-leaf-bg: #e3f1e6;  --tone-leaf-fg: #1f5c39;
  --tone-water-bg: #e5eff7; --tone-water-fg: #2c5f86;
  --tone-sun-bg: #fbf0d8;   --tone-sun-fg: #8a5200;
  --tone-clay-bg: #f3e9e1;  --tone-clay-fg: #7a4a2a;
  --tone-sky-bg: #e4f1f6;   --tone-sky-fg: #225e73;
  --tone-plum-bg: #f0e8f1;  --tone-plum-fg: #6b3f6e;
  --tone-slate-bg: #edf0ea; --tone-slate-fg: #4c5a4a;

  /* focus + scrim */
  --focus: #2f7d4f;
  --scrim: rgba(8, 16, 10, 0.55);

  /* spacing */
  --space-1: 0.25rem;
  --space-2: 0.5rem;
  --space-3: 0.75rem;
  --space-4: 1rem;
  --space-5: 1.25rem;
  --space-6: 1.5rem;
  --space-7: 1.75rem;
  --space-8: 2rem;
  --space-10: 2.5rem;
  --space-12: 3rem;
  --space-16: 4rem;
  --section-gap: 2rem;
  --gutter: 1rem;

  /* radii */
  --r-xs: 8px;
  --r-sm: 10px;
  --r-md: 12px;
  --r-lg: 16px;
  --r-xl: 20px;
  --r-2xl: 24px;
  --r-pill: 999px;

  /* type */
  --font-sans: "Manrope", ui-sans-serif, system-ui, sans-serif;
  --font-mono: ui-monospace, "SFMono-Regular", Menlo, monospace;
  --text-display: clamp(2.25rem, 6vw, 3rem);
  --text-title: 1.75rem;
  --text-h2: 1.375rem;
  --text-h3: 1.0625rem;
  --text-body: 0.9375rem;
  --text-sm: 0.8125rem;
  --text-btn: 0.875rem;
  --text-field: 1rem;
  --text-xs: 0.75rem;
  --text-2xs: 0.6875rem;

  /* elevation */
  --shadow-sm: 0 1px 2px rgba(14, 31, 20, 0.06), 0 1px 3px rgba(14, 31, 20, 0.04);
  --shadow-md: 0 8px 24px rgba(14, 31, 20, 0.10);
  --shadow-lg: 0 20px 48px rgba(14, 31, 20, 0.16);
  --shadow-sheet: 0 -12px 40px rgba(14, 31, 20, 0.18);
  --shadow-float: 0 10px 28px rgba(14, 31, 20, 0.22);

  /* motion */
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --dur-fast: 120ms;
  --dur-base: 180ms;
  --dur-slow: 280ms;

  /* layout */
  --tap: 44px;
  --topbar-h: 56px;
  --tabbar-h: 64px;
}

:root[data-theme="dark"] {
  color-scheme: dark;
  --canvas: #0a0e0b;
  --canvas-2: #060907;
  --surface: #131a14;
  --surface-2: #1a231b;
  --surface-3: #222d23;
  --line: #2b362c;
  --line-strong: #3a473b;
  --text: #f2f6ef;
  --text-2: #b6c2b2;
  --text-3: #8e9c8a;
  --ink: #050805;
  --ink-2: #0f1710;
  --hero-surface: linear-gradient(160deg, #101b12, #0b140d 55%, #070d08);
  --leaf: #5fd08a;
  --leaf-strong: #7be0a2;
  --leaf-soft: rgba(95, 208, 138, 0.14);
  --leaf-bright: #8ce9b0;
  --sun: #e9b25f;
  --sun-soft: rgba(233, 178, 95, 0.14);
  --alert: #f08a7c;
  --alert-soft: rgba(240, 138, 124, 0.14);
  --water: #8cb8dd;
  --water-soft: rgba(140, 184, 221, 0.14);
  --tone-leaf-bg: rgba(95, 208, 138, 0.14); --tone-leaf-fg: #8ce9b0;
  --tone-water-bg: rgba(140, 184, 221, 0.14); --tone-water-fg: #a9cdec;
  --tone-sun-bg: rgba(233, 178, 95, 0.14); --tone-sun-fg: #f0c884;
  --tone-clay-bg: rgba(206, 152, 113, 0.14); --tone-clay-fg: #e0b18d;
  --tone-sky-bg: rgba(131, 196, 214, 0.14); --tone-sky-fg: #a7d7e4;
  --tone-plum-bg: rgba(196, 151, 200, 0.14); --tone-plum-fg: #dcb3df;
  --tone-slate-bg: rgba(182, 194, 178, 0.12); --tone-slate-fg: #c8d3c5;
  --focus: #5fd08a;
  --scrim: rgba(0, 0, 0, 0.68);
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.4);
  --shadow-md: 0 8px 24px rgba(0, 0, 0, 0.45);
  --shadow-lg: 0 20px 48px rgba(0, 0, 0, 0.55);
  --shadow-sheet: 0 -12px 40px rgba(0, 0, 0, 0.55);
  --shadow-float: 0 10px 28px rgba(0, 0, 0, 0.6);
}

/* Desktop keeps the 15 px field text; touch keeps 16 px so iOS never zooms. */
@media (hover: hover) and (pointer: fine) {
  :root {
    --text-field: 0.9375rem;
  }
}
```
