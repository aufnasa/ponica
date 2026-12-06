# Ponica frontend contract (v1)

Hard interface contract for parallel work on `apps/web`. **Implement these exports and file paths
exactly**; if a change is unavoidable, message the Lead first. Read
[`design-system.md`](design-system.md) for visuals and [`api-contract.md`](api-contract.md) for data.

> **Design-system contract:** the UI follows one shared design-system contract (design-system §15). Routes,
> page components, hooks, providers and test ids below are unchanged; the token names, class contract and
> provider/font wiring are described in §3, §7 and §8. Product data and flows are Ponica's.

## 1. Ownership map (write scopes)

| Owner | Files |
|---|---|
| **Lead** | root config, `apps/web/index.html`, `apps/web/vite.config.ts`, `public/icons/*`, docs, CI, `scripts/generate-icons.mjs` |
| **web-shell** | `src/main.tsx`, `src/router.tsx`, `src/styles/{tokens,base,system}.css`, `src/components/ui/*`, `src/components/shell/*`, `src/components/product/{CropIcon,CropTile,CropIcon,MethodChip,MethodIcon,StageStepper,OverlapTimeline,SlotGrid,BatchRow,PushPrompt}.tsx`, `src/lib/{api,hooks,format,theme,i18n,push,image,offline,toast}.ts(x)`, `src/i18n/resources/{en,ms}/common.json`, `src/sw.ts`, `src/test/setup.ts`, `src/pwa.ts` if needed |
| **web-dashboard** | `src/features/dashboard/*`, `src/features/systems/*`, `src/i18n/resources/{en,ms}/{dashboard,systems}.json` |
| **web-batch** | `src/features/batches/*`, `src/i18n/resources/{en,ms}/{batch,scan}.json` |
| **web-misc** | `src/features/crops/*`, `src/features/settings/*`, `src/features/auth/*`, `src/i18n/resources/{en,ms}/{tanam,settings,auth}.json` |
| **backend** | `apps/worker/**` |
| **qa** | `scripts/qa/**`, `apps/web/public/screenshots/*`, `docs/qa-report.md` |

Never edit another owner's files. Never run `pnpm install`, `vite build` (except web-shell), a dev
server, or git write commands. Typecheck your scope with
`pnpm --filter @ponica/web exec tsc --noEmit` after the shell foundation lands.

## 2. Routes and page components

`src/router.tsx` owns the route tree. Each page is a **default export** named exactly as below and
receives no props; read route params through the shell helpers.

| Path | Component (default export) | Owner | Notes |
|---|---|---|---|
| `/` | `src/features/dashboard/HariIniPage.tsx` → `HariIniPage` | web-dashboard | Hari Ini |
| `/sistem` | `src/features/systems/SystemsPage.tsx` → `SystemsPage` | web-dashboard | System list |
| `/sistem/$systemId` | `src/features/systems/SystemDetailPage.tsx` → `SystemDetailPage` | web-dashboard | |
| `/batch/$batchId` | `src/features/batches/BatchDetailPage.tsx` → `BatchDetailPage` | web-batch | |
| `/batch/$batchId/scan` | `src/features/batches/ScanPage.tsx` → `ScanPage` | web-batch | Imbas AI |
| `/tanam` | `src/features/crops/TanamPage.tsx` → `TanamPage` | web-misc | Batch ledger + crops |
| `/tanam/baharu` | `src/features/batches/AddBatchPage.tsx` → `AddBatchPage` | web-batch | 3-step sheet flow |
| `/tetapan` | `src/features/settings/SettingsPage.tsx` → `SettingsPage` | web-misc | |
| `/masuk` | `src/features/auth/LoginPage.tsx` → `LoginPage` | web-misc | Sign in / first-run |

Shell helpers exported from `@/router.tsx`:
```ts
export function useBatchId(): string;   // throws if used outside /batch/$batchId
export function useSystemId(): string;  // throws if used outside /sistem/$systemId
export function navigateTo(path: string): void;
```

The shell renders: skip link, desktop sidebar (≥56rem), mobile top bar, `<main id="main" class="page-wrap">`
as the app's single internal scroll region, mobile bottom tab bar, quick-add sheet, toasts, and the in-flow
update/offline banners. `/masuk` uses the bare `auth-shell` (`<div class="auth-root">` + skip link +
`<main id="main" class="page-wrap is-auth">`) with no sidebar or bars. Pages render `<PageHead …>` then their
sections inside the page container; the shell owns `<h1>`? **No** — each page renders its own `<h1>` exactly
once via `<PageHead title=…>`.

## 3. Foundation CSS + mobile-native baseline (Lead-owned / web-shell)

The UI follows one shared design-system contract (see design-system §15). Three
foundation files are the only source of visual primitives:

- `styles/tokens.css` — **the single token source** (light `:root`, neutral OKLCH dark ladder under
  `:root[data-theme='dark']` with the dark `--canvas` authored as `#0a0a0a` then `oklch(14.5% 0 none)`,
  brand-mark tokens, reduced-transparency/contrast overrides, the iOS field override): paper/ink/jade roles,
  Plus Jakarta Sans, radius/space/motion/layout roles. No component may hardcode a hex colour, a literal
  radius ≥ 24 px, any `box-shadow` or a font stack outside this file. The flat-surface amendment (6
  December 2026) makes every component border exactly 1 px and forbids shadows entirely — elevation is the
  1 px hairline plus the surface ladder; do not add a shadow to a new component. The temporary legacy-name
  aliases used during the staged adoption were removed when the contract was adopted; new code uses only the shared
  roles.
- `styles/base.css` — **the shared base** plus a clearly-marked "Ponica native layer"
  (`#root` viewport height/isolation, `[hidden]`, `img { object-fit: cover }`, control
  `user-select`/`touch-callout`/`touch-action`, and the coarse-pointer 16 px field floor). It loads the
  self-hosted Plus Jakarta Sans variable woff2 (`src/assets/fonts/`) by `@font-face` and owns the
  mobile-native baseline below.
- `styles/system.css` — **the shared stylesheet** (with two retired-token value fixes in the file
  viewer — backdrop `var(--ink-surface)`, preview canvas `var(--surface)` — and every hover rule
  capability-gated behind `(hover: hover) and (pointer: fine)`), followed by one clearly-marked
  "Ponica shell adaptation — scrolling mechanics only" block: `.app` internal-scroll flex/grid at
  `100dvh`, `.app-main`, the internal `.page-wrap` scroller (`data-scroll-region="app-main"`), suppressed
  `#main` focus ring, `.page-wrap.is-auth`, the bare `.auth-root` auth shell, `.shell-notices`,
  `:has(.sticky-foot)` clearance + `.sticky-foot` (parked above the tab bar on phones with a trailing
  page inset of tab-bar height + safe area + 1 px so bottom content clears it, flush on desktop),
  `.topbar.is-elevated`, route-enter keyframes, control-shaped anchor links without the prose hover
  underline, quick-add rows, reduced-transparency tab bar and `.sheet-grab`
  touch-action. It never changes the visual language.

Primitives the shared stylesheet does not define live in `components/ui/ui.css` (spinner, skeleton, date
field, stepper, error state, press feedback); the sheet chrome — `.sheet*`, the drag layers and the
`body:has(.sheet-backdrop) .page-wrap` scroll lock — lives in `components/ui/sheet.css`; product components
own `components/product/product.css`. All of it is token-only.

`styles/base.css` must implement this mobile-native baseline (current implementation; the `.app` height
rule lives in `system.css`'s shell adaptation block):

```css
html {
  -webkit-tap-highlight-color: transparent;
  -webkit-text-size-adjust: 100%;
  overflow-x: clip;
  overscroll-behavior: none;
  scroll-behavior: smooth;
}
body { min-height: 100dvh; overflow-x: clip; overscroll-behavior: none; }
#root { min-height: 100dvh; isolation: isolate; }
[hidden] { display: none; }
img { object-fit: cover; }
.app { height: 100dvh; }                       /* app shell, never 100vh (system.css) */
input, textarea, select { font-size: var(--text-field); }
@media (pointer: coarse) {
  :root { --text-field: 1rem; }                /* class-based fields read the token */
  input, textarea, select, .input, .select, .textarea { font-size: 16px; } /* iOS never zooms */
}
button, a, summary, [role="button"], [role="tab"], [role="radio"] {
  touch-action: manipulation;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
input, textarea { -webkit-user-select: text; user-select: text; }
@media (hover: hover) and (pointer: fine) { /* every :hover rule lives in here */ }
.topbar { padding-top: env(safe-area-inset-top, 0px); }
.tabbar, .sticky-foot { padding-bottom: env(safe-area-inset-bottom, 0px); }
.sheet { padding-bottom: calc(1rem + env(safe-area-inset-bottom, 0px)); }
.sheet-body { overscroll-behavior: contain; }
@media (prefers-reduced-motion: reduce) {
  /* collapse everything by default; the sheet/page fade may override with an opacity-only
     animation of at most 200 ms (no transform), which is the reduced-motion equivalent */
  *, *::before, *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; }
}
```

Viewport meta, the light/dark `theme-color` tags (`#f4f6f8` / `#0a0a0a`) and the apple meta tags live in
`index.html` (Lead-owned); the manifest keeps the brand install identity (`theme_color` #1d5a43,
`background_color` #f7f4ea) for install/splash only. `lib/theme.tsx` syncs both `theme-color` metas from an
explicit `THEME_COLORS` map (light `#f4f6f8`, dark `#0a0a0a`), sets `<html data-theme>` and keeps
`<html lang>` in sync. Safe-area padding on the top bar, tab bar, sheet and sticky footer comes from the
`--safe-*` tokens.

Reduced motion is not the same as no feedback: under `reduce` the shell removes every transform animation
(springs jump to their target, sheet/photo drag gestures are disabled, route pushes/pops become opacity-only
fades, raised-add/press scale is dropped) and keeps at most a 200 ms opacity cross-fade; transitions collapse
to ~0 ms. Materials additionally respect `prefers-reduced-transparency: reduce` (opaque, no blur) and
`prefers-contrast: more`.

### 3.1 Motion foundation (web-shell)

`apps/web/src/lib/motion.ts` is the only animation engine (no Motion/Framer dependency; ~1.5 kB):
`spring({from,to,velocity,config,onUpdate,onComplete})`, `SPRING.sheet` (`0.8 / 0.3`),
`SPRING.control` (`0.92 / 0.28`), `SPRING.default` (`1 / 0.35`), `projectMomentum`,
`rubberband`, `velocityOver`, `pushSample`, `prefersReducedMotion`, `clamp`, `isHorizontal`.

Hard rules for interactive motion:
- Animate only `transform` and `opacity`. Since springs write every frame, never put a CSS `transition`
  on the same property.
- On interrupt, read the live presentation value (computed matrix) and start from it; pass the release
  velocity into the settle. Never animate from the logical target.
- Pick flick outcomes with `projectMomentum` on top of the release position; rubber-band against bounds.
- Reduced motion: skip the spring and return instantly or opacity-fade ≤200 ms; gesture drags are disabled.
- Haptics: `hapticSelection` on selection change, `hapticImpact` on a threshold crossing/commit
  (`lib/haptics.ts`); success/error keep their own patterns. Android-only, no-op elsewhere.
- `apps/web/src/components/shell/nav-motion.css` owns the directional `.route-enter.is-push/is-pop/is-tab`
  animations and the edge-swipe layers; `useEdgeSwipeBack.ts` owns the gesture state machine (philosophy:
  enhancement over the top-bar back control; never runs while a sheet/viewer/dialog is open).
- `PhotoViewer` takes an optional `originRect?: { left; top; width; height } | null` so the image can
  materialise from the tapped thumbnail; callers pass the thumbnail's `getBoundingClientRect()`.
 `styles/system.css` owns every shared class from design-system §7 (`.card`, `.row`,
`.badge`, `.btn`, `.field`, `.input`, `.sheet`, `.note`, `.empty`, `.stat`, `.chip`, `.list--divided`,
`.page-head`, `.page`, `.topbar`, `.tabbar`, `.site-nav`, `.toast`, `.segmented`, `.filters`, `.switch`,
`.search`, `.progress`, `.icon-tile`, `.tone-*`, …); `ui.css`/`sheet.css` add the primitives the shared
stylesheet does not define; the two PWA banners are plain `.note` notices in `.shell-notices` (the
`update-banner` / `offline-banner` test ids stay). Feature CSS files are scoped by their page root class
(`.page-hari-ini`, `.page-sistem`, `.page-system-detail`, `.page-batch`, `.page-add-batch`, `.page-scan`,
`.page-tanam`, `.page-tetapan`, `.page-masuk`) and use tokens only.

## 4. API client — `@/lib/api`

```ts
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly retryAfterSeconds?: number;
}

export const api: {
  session(): Promise<SessionResponse>;
  signUp(input: SignUpInput): Promise<AuthResponse>;
  signIn(input: SignInInput): Promise<AuthResponse>;
  signOut(): Promise<void>;
  identify(input: IdentifyInput): Promise<IdentifyResponse>; // status only, no display name
  setPassword(input: SetPasswordInput): Promise<AuthResponse>; // requires the one-time inviteToken
  users(): Promise<UsersResponse>;
  addUser(input: CreateUserInput): Promise<CreateUserResponse>; // response carries inviteToken/inviteExpiresAt once
  removeUser(id: string, input: DeleteMemberInput): Promise<void>; // { confirm: "DELETE" }
  dashboard(): Promise<DashboardResponse>;
  systems(): Promise<SystemsResponse>;
  system(id: string): Promise<SystemDetailResponse>;
  createSystem(input: CreateSystemInput): Promise<SystemResponse>;
  updateSystem(id: string, input: UpdateSystemInput): Promise<SystemResponse>;
  deleteSystem(id: string): Promise<void>;
  crops(): Promise<CropsResponse>;
  createCrop(input: CreateCropInput): Promise<CropResponse>;
  updateCrop(id: string, input: UpdateCropInput): Promise<CropResponse>;
  deleteCrop(id: string): Promise<void>;
  batches(status?: "active" | "ready" | "completed" | "all"): Promise<BatchesResponse>;
  batch(id: string): Promise<BatchResponse>;
  createBatch(input: CreateBatchInput): Promise<BatchResponse>;
  updateBatch(id: string, input: UpdateBatchInput): Promise<BatchResponse>;
  startNursery(id: string, input: StartNurseryInput): Promise<StartNurseryResponse>;
  cancelBatch(id: string, input: CancelBatchInput): Promise<BatchResponse>;
  advanceStage(id: string, input: AdvanceStageInput): Promise<BatchMutationResponse>;
  abTopUp(id: string, input: AbTopUpInput): Promise<BatchMutationResponse>;
  addNote(id: string, input: NoteInput): Promise<LogResponse>;
  logs(id: string): Promise<LogsResponse>;
  aiScan(id: string, file: Blob, locale: Locale): Promise<ScanResponse>;
  vapidPublicKey(): Promise<VapidKeyResponse>;
  subscribePush(input: SubscribeInput): Promise<SubscribeResponse>;
  unsubscribePush(endpoint: string): Promise<void>;
  testPush(): Promise<TestPushResponse>;
  version(): Promise<VersionResponse>;
  settings(): Promise<SettingsResponse>;
  updateSettings(input: UpdateSettingsInput): Promise<SettingsResponse>;
  deleteAccount(confirm: "DELETE"): Promise<void>;
};
```
`ApiError` must carry `error.code` for localized handling. Network failure (no HTTP response) throws
`ApiError` with `code: "INTERNAL"` and `status: 0`.

## 5. Data hooks — `@/lib/hooks`

TanStack Query v5 wrappers. Queries:

| Hook | Returns |
|---|---|
| `useSession()` | `UseQueryResult<SessionResponse>` (staleTime ∞, invalidated on sign in/out) |
| `useUsers(enabled = true)` | `UseQueryResult<UsersResponse>` (owner-only; pass `session.user.isOwner`) |
| `useDashboard()` | `UseQueryResult<DashboardResponse>` |
| `useSystems()` | `UseQueryResult<SystemsResponse>` |
| `useSystem(id: string)` | `UseQueryResult<SystemDetailResponse>` |
| `useCrops()` | `UseQueryResult<CropsResponse>` |
| `useBatches(status?: "active" \| "ready" \| "completed" \| "all")` | `UseQueryResult<BatchesResponse>` |
| `useBatch(id: string)` | `UseQueryResult<BatchResponse>` |
| `useLogs(id: string)` | `UseQueryResult<LogsResponse>` |
| `useDeleteLog(batchId: string)` | `void` mutation of `logId: string`; invalidates batch/logs/dashboard and toasts success |
| `useVersion()` | `UseQueryResult<VersionResponse>` (staleTime 1 h) |

Mutations (TanStack `useMutation`; they invalidate the affected queries and show error toasts
themselves — pages do not need to duplicate that):

| Hook | Variables |
|---|---|
| `useSignIn()` | `SignInInput` |
| `useSignUp()` | `SignUpInput` |
| `useSignOut()` | `void` |
| `useIdentify()` | `IdentifyInput` (login step 1; inline errors, no toast) |
| `useSetPassword()` | `SetPasswordInput` (first login for an owner-provisioned account; applies session + invalidates) |
| `useAddUser()` | `CreateUserInput` (owner-only) |
| `useRemoveUser()` | `string` (member id, owner-only) |
| `useCreateSystem()` | `CreateSystemInput` |
| `useUpdateSystem()` | `{ id: string } & UpdateSystemInput` |
| `useDeleteSystem()` | `{ id: string }` |
| `useCreateCrop()` | `CreateCropInput` |
| `useUpdateCrop()` | `{ id: string } & UpdateCropInput` |
| `useDeleteCrop()` | `{ id: string }` |
| `useCreateBatch()` | `CreateBatchInput` |
| `useUpdateBatch()` | `{ batchId: string } & UpdateBatchInput` |
| `useStartNursery()` | `{ batchId: string } & StartNurseryInput` (success toast + navigate to new batch is caller's choice; hook stores it in `onSuccess` result) |
| `useCancelBatch()` | `{ batchId: string } & CancelBatchInput` |
| `useAdvanceStage()` | `{ batchId: string } & AdvanceStageInput` |
| `useAbTopUp()` | `{ batchId: string } & AbTopUpInput` |
| `useAddNote()` | `{ batchId: string } & NoteInput` |
| `useAiScan()` | `{ batchId: string; file: Blob }` (locale from i18n) |
| `useUpdateSettings()` | `UpdateSettingsInput` |

Offline behaviour (shell-owned): `useAdvanceStage`, `useAbTopUp`, `useAddNote`, and `useCreateBatch`
fall back to the IndexedDB queue when `navigator.onLine === false` or a network error occurs:
the mutation resolves successfully with the optimistic payload, a toast says the entry is saved on
the device, queries are invalidated, and the queue flushes on `online`. Set
`meta.suppressOfflineToast` on the mutation options to opt out. Everything else surfaces `ApiError`.

## 6. Formatting — `@/lib/format`

All dates go through these helpers (never call `toLocaleDateString` from a page):

```ts
export function useNow(intervalMs?: number): number;                  // default 60_000
export function formatDate(ts: number, locale: Locale): string;       // "12 Jan 2027"
export function formatDateShort(ts: number, locale: Locale): string;  // "12 Jan"
export function formatWeekdayDate(ts: number, locale: Locale): string;// "Sabtu, 12 Jan 2027"
export function formatRelativeDay(ts: number, locale: Locale, now?: number): string;
// "Hari ini" | "Esok" | "Semalam" | "3 hari lagi" | "Lewat 2 hari" (BM) / EN mirror
export function formatDays(days: number, locale: Locale): string;     // "25 hari" / "25 days"
export function formatDateTime(ts: number, locale: Locale): string;   // "12 Jan 2027, 20:00"
export function formatSlotCount(used: number, total: number, locale: Locale): string; // "2/6 slot"
```

Relative strings come from `common.json` (`relative.*`), including overdue handling.

## 7. Providers — main.tsx (web-shell)

`main.tsx` imports `styles/tokens.css` → `styles/base.css` → `styles/system.css` (Plus Jakarta Sans is
loaded by `base.css`'s `@font-face` from `src/assets/fonts/`, so there is no font-package import);
boots i18n synchronously from `ponica.lang` (fallback `ms`); wraps
`<ThemeProvider><QueryClientProvider><RouterProvider router={router} /></QueryClientProvider></ThemeProvider>`.
`<ToastProvider>` is rendered inside the shell layouts (`AppShell`), which also mount the quick-add sheet,
top/tab bars and the in-flow PWA notices. Registers the service worker via `./pwa`
(`virtual:pwa-register` under the hood) and exposes the update state to the shell. The ThemeProvider owns
`<html data-theme>`, both `theme-color` meta contents from the explicit `THEME_COLORS` map
(light `#f4f6f8`, dark `#0a0a0a`) and the iOS status-bar meta; the manifest keeps the brand install
identity (`#1d5a43` / `#f7f4ea`).

## 8. UI primitives — `src/components/ui/*` (web-shell)

Every primitive emits the shared `system.css` class contract (plus `ui.css`/`sheet.css` for the pieces the shared
stylesheet does not define) and never hardcodes a colour. All accept `className?: string` and
forward `data-testid`. UI icons come from the one Lucide adapter (`./icons.tsx`, `aria-hidden` always,
named exports preserved). Common shapes:

```ts
Button: { variant?: "primary"|"secondary"|"ghost"|"danger"; size?: "sm"|"md"|"lg"; block?: boolean; loading?: boolean; icon?: ReactNode } & ButtonHTMLAttributes
IconButton: { label: string; icon: ReactNode; variant?: "ghost"|"secondary" } & ButtonHTMLAttributes
TextLink / AppLink: { to?: string; href?: string; children: ReactNode } (router Link when `to`)
Card: { ink?: boolean; flush?: boolean; children: ReactNode } & HTMLAttributes
CardHead / CardBody / CardFoot: the `.card-head` / `.card-body`(`--flush`) / `.card-foot`
Section: { title: ReactNode; meta?: ReactNode; action?: ReactNode; children: ReactNode; id?: string }
Badge: { tone?: "ok"|"warn"|"danger"|"info"|"leaf"|"jade"|"neutral"; dot?: boolean; children: ReactNode }
StatusBadge: { state: "ok"|"due"|"overdue"|"done"|"active"|"draft"|"needs_action"|"critical" }
TaskKindBadge: { kind: "germinate"|"ab_topup"|"harvest" }
Row: { as?: "button"|"link"|"div"; to?: string; onClick?; tile?: ReactNode; title: ReactNode; sub?: ReactNode; value?: ReactNode; note?: ReactNode; chevron?: boolean }
Field: { label: ReactNode; htmlFor: string; hint?: ReactNode; error?: ReactNode; children: ReactNode }
Input / Textarea / Select: native props with `.input` / `.textarea` / `.select` classes
DateField: { id: string; value: string /* YYYY-MM-DD */; onChange(value: string): void; label?: ReactNode; error?: ReactNode; max?: string; min?: string }
Stepper: { id: string; value: number; min: number; max: number; onChange(value: number): void; label: string; suffix?: string }
Segmented<T extends string>: { name: string; value: T; options: { value: T; label: ReactNode }[]; onChange(value: T): void; label?: string }
Switch: { id: string; checked: boolean; onChange(checked: boolean): void; label: ReactNode; description?: ReactNode }
Sheet: { open: boolean; onClose(): void; title: string; description?: string; children: ReactNode; footer?: ReactNode; size?: "md"|"lg" }
PageHead: { title: ReactNode; sub?: ReactNode; backTo?: string; action?: ReactNode }   // renders the page's single <h1>
Note: { tone?: "leaf"|"jade"|"warn"|"danger"|"info"|"inset"; title?: ReactNode; children: ReactNode }
EmptyState: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode }
ErrorState: { error: unknown; onRetry?(): void; title?: ReactNode }
Skeleton: { lines?: number; height?: string }
Stat: { label: ReactNode; value: ReactNode; hint?: ReactNode }
Chip: { selected?: boolean; tone?: "leaf"|"water"|"sun"|"clay"|"sky"|"plum"|"slate"|"jade"; children: ReactNode } & ButtonHTMLAttributes
Disclosure: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean }
Progress: { value: number; max: number; label: string }   // role="progressbar" + `.progress`/`.progress-caption`
Spinner: { label?: string }
PhotoViewer: { open: boolean; src: string | null; label: string; originRect?: { left; top; width; height } | null; onClose(): void }
```

**Legacy tone names are mapped internally, not exposed visually.** The retired Ponica tone names
(`leaf`, `water`, `sun`, `clay`, `sky`, `plum`, `slate`) still appear in product data and existing page
props; `Badge`/`Note`/`Chip` map them onto the state classes and seven identity families
(design-system §3.3) so pages keep compiling unchanged. New code uses the shared names (`jade`, `warn`,
`danger`, `info`; identity families `jade/blue/violet/amber/rose/cyan/slate`) and never treats identity
tones as state.

## 9. Product components (web-shell)

Built on the shared contract (`.row`, `.icon-tile.tone-*`, `.chip`, `.card`, `.progress`, `.note`) and
styled in `components/product/product.css`; geometry that is Ponica's signature is kept (the chart and
grids are instruments, not copied layouts), but surfaces, type and colour roles follow the shared contract.

```ts
CropIcon: { crop: CropRef | Crop; size?: number }                  // SVG identity glyph by crop id/tone
CropGlyph: { crop: CropRef | Crop; size?: number }                 // bare glyph for slots/holes
CropTile: {
  crop: Crop;
  selected?: boolean;
  onSelect?(crop: Crop): void;
  meta?: boolean;
  trailing?: ReactNode;   // action-row affordance (e.g. Tanam edit chevron)
  ariaLabel?: string;     // accessible name for action rows
}
MethodIcon: { method: HydroMethod; size?: number }
MethodChip: { method: HydroMethod }
StageStepper: { stage: Stage; stageChangedAt?: number | null; compact?: boolean }
OverlapTimeline: {
  current: { crop: CropRef; startAt: number; harvestAt: number };
  next?: { crop: CropRef; germinateAt: number; harvestAt: number } | null;
  now?: number; variant?: "preview" | "full"; onViewFull?(): void;
}
SlotGrid: { totalSlots: number; batches: { id: string; crop: CropRef; slotsUsed: number }[]; size?: "sm"|"md"; interactive?: boolean; onEmptySlot?(): void; label?: string }
BatchRow: { batch: BatchView; showSystem?: boolean }               // links to /batch/$batchId itself
PushPrompt: { variant?: "card" | "compact" }                       // self-contained; may render null
toneFamily(tone, isPreset?) / toneClass(tone, isPreset?): ProductTone
  // Ponica crop/method tone → identity family (jade/blue/violet/amber/rose/cyan/slate)
```
`OverlapTimeline` renders an `aria-hidden` chart plus a real text summary (component i18n: common
namespace) and never allows horizontal scrolling inside its card at 320–430 px. Identity tones are
resolved through `toneClass` (design-system §3.3) — jade is never an identity tint.

## 10. i18n

- One namespace per workstream: `common` (web-shell), `dashboard`, `systems` (web-dashboard),
  `batch`, `scan` (web-batch), `tanam`, `settings`, `auth` (web-misc).
- Files: `src/i18n/resources/en/<ns>.json`, `src/i18n/resources/ms/<ns>.json` — **both languages,
  every key**, BM primary copy, EN mirror. `ms` is the default; no fallback inside EN.
- Namespaces are discovered with `import.meta.glob("../i18n/resources/*/*.json", { eager: true })`.
  Use `useTranslation("<ns>")`; pages may read `common` keys for shared labels.
- `common.json` keys guaranteed by web-shell:
  `nav.{hariIni,sistem,tanam,tetapan,rekod,masuk,brandSub,mainLabel,skipToContent}`,
  `actions.{save,cancel,delete,edit,close,back,retry,dismiss,reload,confirm,add,viewAll,seeAll}`,
  `status.{ok,due,overdue,done,active,cancelled,draft,needsAction,critical}`,
  `stages.{germination,seedling,vegetative,readyToHarvest,harvested}`,
  `methods.{kratky,dwc,nft,wick}`, `health.{healthy,needsAttention,critical}`,
  `relative.{today,tomorrow,yesterday,inDays,overdueDays,daysAgo}`,
  `units.{days,day,slots,liter,ml,cm}`, `a11y.{loading,close,openMenu,moreActions}`,
  `errors.{generic,network,required,invalid,rateLimited,aiLimit,signupsLocked,invalidCredentials}`,
  `app.{name,tagline,privacy}`, `pwa.{updateTitle,updateBody,reload,offlineTitle,offlineBody,pushPromptTitle,…}`.
  `nav.brandSub` is the sidebar brand subtitle ("Jurnal hidroponik" / "Hydroponic log").
  Other shared-component copy (timeline lanes, push prompt, quick add) also lives in `common`.
- Never concatenate translated fragments; use interpolation (`{{count}} hari`).
- `setLocale(locale)` from `@/lib/i18n` updates i18next, `<html lang>`, `ponica.lang`, and PATCHes
  server settings when signed in.

## 11. test ids (QA contract)

The authoritative list is the `STATE_CONTRACT` in `scripts/qa/audit.mjs`; this is its mirror.
`required` ids must be present and visible, `mustContain` ids need the given count, `optional` ids may
legitimately render null, and `absent` ids must not render in that state.

- shell: `app-shell` (signed-in) / `auth-shell` (bare `/masuk` shell), `site-nav`, `skip-link`,
  `topbar`, `tabbar`, `tab-hari-ini`, `tab-sistem`, `tab-tanam`, `tab-tetapan`, `quick-add`,
  `quick-add-sheet`, `update-banner`, `update-reload`, `offline-banner`, `toast`
- dashboard (`hari-ini`): required `page-hari-ini`, `task-list`, `batch-list`, `activity-list`;
  must contain `task-card` ≥1, `zero-gap-card` ≥1, `zero-gap-start` ≥1; optional `push-prompt`,
  `task-action`
- systems list (`sistem-list`): required `page-sistem`, `system-list`, `system-create`; must contain
  `system-row` ≥2
- system detail (`system-detail`): required `page-system-detail`, `slot-grid`, `system-batch-list`,
  `system-edit`, `system-delete`
- batch detail (`batch-detail`): required `page-batch`, `stage-stepper`, `ab-topup`, `ai-scan`,
  `log-timeline`, `log-delete`, `batch-menu`; must contain `overlap-timeline` ≥1; optional `harvest-confirm`;
  the log-delete confirm sheet uses `log-delete-sheet`, `log-delete-confirm`, `log-delete-cancel`
- add batch: step 1 required `page-add-batch`, `add-step-1`, `add-next`; step 2 required
  `page-add-batch`, `add-step-2`, `add-next`, `add-back`, must contain `crop-list` ≥1, optional
  `add-plant`; step 3 required `page-add-batch`, `add-step-3`, `add-date`, `add-submit`, `add-back`
- tanam (`tanam`): required `page-tanam`, `batch-filter`;
- tanam crops tab (`tanam-crops`): required `page-tanam`, `crop-list`; optional `crop-create` (the
  harness switches the `tanam-view` segmented control to `crops`)
- settings (`tetapan`): required `page-tetapan`, `settings-language`, `settings-theme`,
  `settings-push`, `settings-version`, `settings-signout`, `settings-users`, `settings-add-user`;
  must contain `settings-user-row` ≥1; optional `settings-remove-user`; **absent** `settings-signups`
- auth: `login` (e-mail step) required `page-masuk`, `auth-email`, `auth-submit`, optional
  `masuk-language`, **absent** `auth-mode-toggle`, `auth-password`, `auth-confirm-password`;
  `login-password` required `page-masuk`, `auth-identity`, `auth-password`, `auth-submit`, `auth-back`,
  optional `auth-reveal-password`, **absent** `auth-email`, `auth-confirm-password`,
  `auth-mode-toggle`; `login-setup` required the same as `login-password` plus
  `auth-confirm-password`, optional `auth-reveal-password`, `auth-reveal-confirm`, **absent**
  `auth-email`, `auth-mode-toggle`
- scan (not in the runtime state matrix, kept as page requirement): `page-scan`, `scan-input`,
  `scan-analyzing`, `scan-result`, `scan-update-stage`, `scan-save`
- extra page-level ids not in the audit matrix: `settings-add-user-email`,
  `settings-add-user-name`, `settings-add-user-submit`, `scan-camera`, `tanam-view`, `crop-save`,
  `crop-form`, `add-plant`, `task-harvest-confirm`

## 12. Page requirements (summary — full visual detail in design-system §8)

Each page reuses the pattern mapped to it in design-system §8 (visual detail and the component
contract are in design-system §7), and each ships: loading skeleton, empty state, error state
(`ErrorState`), and its full interaction path in **both languages**. All interactive targets ≥ 44×44 px
effective, visible focus ring, labels wired with `htmlFor`/`aria-describedby`, one `<h1>`. No page may
hardcode user-facing English/BM strings; no fabricated numbers (dates come from the API/shared
scheduler).

- **Hari Ini** (**Ringkasan cockpit**): `.page-hari-ini` with `PageHead` greeting + real date; the
  ink `.card--ink.dash-hero` (`.hero-glow`, `.hero-label`, `.hero-value`, `.hero-caption`, slot-usage
  `.gauge`, `.stat.on-ink` tiles) and a due/overdue `.note`; task cards (`.card.task-list`, overdue first,
  up to 3, one `.task-action` each) with a quiet "Tiada tindakan hari ini" `.empty-inline` state; active
  batch rows (2–4) and the zero-gap instrument card with `Mulakan semaian` when due; 3 newest activity
  entries; first-run empty state (no systems) with CTA. Mobile one column; ≥75rem two columns.
  `PushPrompt` appears here only after the first batch exists.
- **Sistem list** (**Folder list**): page head + primary create; `.card.system-card` rows
  (`.row-metric.system-row`) with method identity tile, slots used/total figures and a progress track, plus
  a compact SlotGrid preview; empty state explaining the four methods in one line each.
- **Sistem detail** (**Folder detail**): page head with desktop back + name + method + edit;
  SlotGrid; batches; method guide card from shared `METHOD_PRESETS` (never invented) — identity header + AB-interval fact + guidance copy + check-icon checklist; AB due; add
  batch; delete with inline confirm naming affected batches.
- **Batch detail** (**Folder detail**): crop + method + system + slot count; StageStepper; dates
  block (semai, pindah tanam, jangkaan tuai, semaian seterusnya, AB due); overlap timeline when a next
  crop exists; log timeline (rows carry a quiet 44 px trash action → `log-delete-sheet` confirm); sticky footer `Top-up AB` + `Imbas AI`; menu for stage change/harvest/cancel;
  harvest confirm explains what it frees and the next germination date.
- **Tambah batch** (**add form**): 3 steps within one page (`Sistem & slot` → `Tanaman` →
  `Tarikh`), inline validation, sticky action footer, review step shows computed harvest + next
  germination before saving via `computeBatchDates` (import from `@ponica/shared`), past date allowed
  with the note that it starts at `Semai`. No hidden calculations.
- **Imbas AI** (**scanner**): choose/capture photo → compressed preview (≤1024 px WebP ~80% via
  `compressImage`) → analysing state with cancel → `ScanResultCard` → log saved by the mutation;
  stage-diff chip applies `useAdvanceStage`. Failure states: permission/upload fallback, offline,
  daily limit (fixed localized copy from spec §6.4), generic AI unavailable. Footnote
  `Cadangan AI, bukan diagnosis.` on every result.
- **Tanam** (shared **Folder-list pattern**): segmented `Batch` / `Tanaman`; each tab renders only its own
  section; the page-head primary CTA is tab-aware — `Tambah batch` on Batch, `Tambah tanaman`
  (`crop-create`, opens the crop sheet) on Tanaman — and is hidden while that tab's empty state is
  showing (the empty-state button carries the same id); filterable batch ledger (Aktif, Sedia tuai,
  Selesai); the crop library is the shared `.crop-list` hairline card of `CropTile` rows with
  presets + custom crops (total days, AB interval); custom crop form
  with BM/EN names, day fields, AB interval, inline validation (total ≤ 365).
- **Tetapan** (**card stack**, `.page--narrow`): sections in landed order — **Akaun** (owner:
  household member list with role/status, add member by e-mail + optional name, remove member with inline
  confirm; member: own account + owner-managed note), **Paparan** (full-width icon-only System/Light/Dark segmented — monitor / sun / moon
  with localized `sr-only` names, 44 px segments, raised selection pill + `aria-checked`),
  **Bahasa** (instant segmented), **Peringatan** (permission state, test notification, per-type switches),
  **Sistem** (manage), **Data** (delete account with inline confirm), **Perihal** (version, update check,
  self-hosted note), destructive Log keluar row at the very bottom.
- **Masuk** (**Login**): no public registration, one centred auth card on the canvas. First run
  (0 users) shows owner registration (e-mail + password + confirm, three first-run steps, self-hosted
  privacy footnote). Once accounts exist it is a 3-step card: e-mail → `useIdentify` → password
  (`useSignIn`) or create-password (`useSetPassword`, password + confirm); identity row with "Tukar
  e-mel"; inline specific errors (unknown e-mail → ask the owner to add you, wrong password, rate limit
  with retry, mismatch); no social login; BM primary, language switch available before auth. No
  registration affordance when users exist.

## 13. Definition of done per workstream

1. `pnpm --filter @ponica/web exec tsc --noEmit` clean (whole app, at integration time).
2. Both locale files complete, no `t()` key missing in either language.
3. All page states implemented (loading/empty/error) and reachable; no `console.error`.
4. Test ids present; 44 px targets; keyboard-operable; ARIA labels on icon-only controls.
5. Feature CSS uses tokens only; no raw hex, no gradients outside the hero/token layer, no emoji.
6. Report back to Lead: files created, checks run and their output, deviations, open questions.
