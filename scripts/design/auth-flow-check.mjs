/**
 * Invite-only household auth flow verification (Lead).
 *
 * Runs against a production build served by a fresh local Worker on :8793
 * (state `.wrangler/authflow-state`, migrations 0001+0002) — the state must start with 0 users.
 *
 * Covers: first-run owner registration → owner adds a household member in Tetapan →
 * member is identified as setup_required on /masuk → sets their password in the app →
 * sees the owner's shared garden data → signs out/in again with the password → owner
 * removes the member and the account stops existing. No public registration affordance
 * is ever shown once accounts exist.
 */
import { mkdir } from "node:fs/promises";
import puppeteer from "puppeteer-core";

const BASE = "http://127.0.0.1:8793";
const OUT = "/Users/ahmadauf/Documents/GitHub/ponica/scripts/design/artifacts/authflow";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OWNER = {
  email: "owner.flow@ponica.test",
  password: "owner-flow-password",
  confirm: "owner-flow-password",
};
const MEMBER = {
  email: "member.flow@ponica.test",
  name: "Aisyah",
  password: "member-flow-password",
};
const UNKNOWN_EMAIL = "stranger.flow@ponica.test";

await mkdir(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  protocolTimeout: 60000,
  args: ["--no-sandbox", "--hide-scrollbars", "--force-color-profile=srgb"],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => pageErrors.push(String(err)));
page.on("requestfailed", (req) => {
  if (req.url().includes("favicon")) return;
  failedRequests.push(`${req.failure()?.errorText ?? "?"} ${req.url()}`);
});
page.on("response", (res) => {
  if (res.status() >= 400 && !res.url().includes("favicon")) {
    // Expected 404s (unknown email) are asserted explicitly; keep the rest visible.
    console.log(`HTTP ${res.status()} ${res.request().method()} ${res.url()}`);
  }
});

const evaluate = (fn, ...args) => page.evaluate(fn, ...args);

async function signOutViaApi() {
  await page.evaluate(async () => {
    await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin" });
  });
  await page.goto(`${BASE}/masuk`, { waitUntil: "networkidle2" });
  await page.waitForSelector('[data-testid="page-masuk"]', { timeout: 20000 });
  await delay(500);
}

async function clearField(testid) {
  await page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    el.focus();
    el.value = "";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, testid);
  await delay(120);
}

async function bodyText() {
  return evaluate(() => document.body.innerText);
}

async function seedGarden() {
  const seeded = await page.evaluate(async () => {
    const post = (path, body) =>
      fetch(path, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const systems = await (await fetch("/api/systems", { credentials: "same-origin" })).json();
    let systemId = systems.systems?.[0]?.id;
    if (!systemId) {
      const created = await post("/api/systems", {
        name: "Auth Flow Rack",
        method: "kratky",
        totalSlots: 4,
      });
      const json = await created.json();
      systemId = json.system.id;
      await post("/api/batches", {
        systemId,
        cropId: "kangkung",
        nextCropId: "sawi",
        slotsUsed: 2,
        startedAt: Date.now() - 20 * 86_400_000,
      });
    }
    const batches = await (await fetch("/api/batches", { credentials: "same-origin" })).json();
    return { systemId, batchCount: batches.batches?.length ?? 0 };
  });
  return seeded;
}

/* ---------------- 1. First run: owner registration ---------------- */
await page.goto(`${BASE}/masuk`, { waitUntil: "networkidle2", timeout: 45000 });
await page.waitForSelector('[data-testid="page-masuk"]', { timeout: 20000 });
await delay(700);
const firstRunText = await bodyText();
check(
  "fresh instance shows owner registration",
  firstRunText.includes("Cipta akaun pemilik") && !!(await page.$('[data-testid="auth-confirm-password"]')),
  firstRunText.slice(0, 120),
);
check(
  "fresh instance shows no sign-in mode toggle",
  (await page.$('[data-testid="auth-mode-toggle"]')) === null,
  "mode toggle still present",
);
await page.screenshot({ path: `${OUT}/first-run-owner-390.png` });

async function typeInto(testid, value) {
  await page.waitForSelector(`[data-testid="${testid}"]`, { timeout: 10000 });
  await page.evaluate(
    (id, next) => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        throw new Error(`Not a text field: ${id}`);
      }
      el.focus();
      const setter = Object.getOwnPropertyDescriptor(
        el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(el, next);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    },
    testid,
    value,
  );
  await delay(120);
  const actual = await page.evaluate(
    (id) => document.querySelector(`[data-testid="${id}"]`)?.value,
    testid,
  );
  if (actual !== value) throw new Error(`Field ${testid} holds ${JSON.stringify(actual)}`);
}

await typeInto("auth-email", OWNER.email);
await typeInto("auth-password", OWNER.password);
await typeInto("auth-confirm-password", OWNER.confirm);
await page.click('[data-testid="auth-submit"]');
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 30000 });
await page.waitForNetworkIdle({ timeout: 12000 }).catch(() => {});
await delay(1000);
check("owner registration signs in and reaches Hari Ini", true);

const seeded = await seedGarden();
check("owner garden seeded", seeded.batchCount >= 1, JSON.stringify(seeded));

/* ---------------- 2. Owner adds a household member ---------------- */
await page.goto(`${BASE}/tetapan`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="settings-users"]', { timeout: 20000 });
await delay(500);
const settingsText = await bodyText();
check(
  "Tetapan shows owner user management and no public-signup toggle",
  settingsText.includes("Pengguna") && !settingsText.toLowerCase().includes("pendaftaran"),
  settingsText.slice(0, 160),
);
await page.click('[data-testid="settings-add-user"]');
await page.waitForSelector('[data-testid="settings-add-user-email"]', { timeout: 8000 });
await typeInto("settings-add-user-email", MEMBER.email);
await typeInto("settings-add-user-name", MEMBER.name);
await page.screenshot({ path: `${OUT}/settings-add-member-390.png` });
await page.click('[data-testid="settings-add-user-submit"]');
await page.waitForFunction(
  (email) =>
    [...document.querySelectorAll('[data-testid="settings-user-row"]')].some((row) =>
      row.textContent?.includes(email),
    ),
  { timeout: 20000 },
  MEMBER.email,
);
const usersText = await bodyText();
check("member appears as waiting for password", usersText.includes("Menunggu"), usersText.slice(-260));
await page.screenshot({ path: `${OUT}/settings-members-390.png` });

/* ---------------- 3. Sign out, no registration affordance ---------------- */
await signOutViaApi();
const signInText = await bodyText();
check(
  "returning sign-in screen shows no registration affordance",
  signInText.includes("Log masuk") &&
    !signInText.includes("Cipta akaun") &&
    !signInText.includes("Akaun pemilik"),
  signInText.slice(0, 140),
);
await page.screenshot({ path: `${OUT}/signin-email-390.png` });

// Unknown e-mail: friendly "not in system" error, still no registration.
await typeInto("auth-email", UNKNOWN_EMAIL);
await page.click('[data-testid="auth-submit"]');
await page.waitForFunction(
  () => (document.body.innerText ?? "").includes("tiada dalam sistem"),
  { timeout: 15000 },
).catch(() => {});
const unknownText = await bodyText();
check(
  "unknown e-mail explains the invite-only model",
  unknownText.includes("tiada dalam sistem") && !unknownText.includes("Cipta akaun"),
  unknownText.slice(0, 200),
);
await clearField("auth-email");

/* ---------------- 4. Invited member: identify → set password ---------------- */
await typeInto("auth-email", MEMBER.email);
await page.click('[data-testid="auth-submit"]');
await page.waitForSelector('[data-testid="auth-confirm-password"]', { timeout: 15000 });
await delay(500);
const setupText = await bodyText();
const identityText = await evaluate(
  () => document.querySelector('[data-testid="auth-identity"]')?.textContent ?? "",
);
check(
  "invited member is offered create-password",
  setupText.includes("Cipta kata laluan") && identityText.includes(MEMBER.email),
  `${setupText.slice(0, 120)} | identity=${identityText}`,
);
await page.screenshot({ path: `${OUT}/member-set-password-390.png` });
await typeInto("auth-password", MEMBER.password);
await typeInto("auth-confirm-password", MEMBER.password);
await page.click('[data-testid="auth-submit"]');
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 30000 });
await page.waitForNetworkIdle({ timeout: 12000 }).catch(() => {});
await delay(1000);
const memberDashboard = await bodyText();
check(
  "member sets password, signs in and sees the shared household garden",
  memberDashboard.includes("Auth Flow Rack") || memberDashboard.includes("Semaian"),
  memberDashboard.slice(0, 200),
);
await page.screenshot({ path: `${OUT}/member-shared-garden-390.png` });
const systemsAsMember = await evaluate(async () =>
  (await (await fetch("/api/systems", { credentials: "same-origin" })).json()).systems.map(
    (system) => system.name,
  ),
);
check(
  "member API returns the owner's systems",
  Array.isArray(systemsAsMember) && systemsAsMember.includes("Auth Flow Rack"),
  JSON.stringify(systemsAsMember),
);

/* ---------------- 5. Member signs out and back in with the password ---------------- */
await signOutViaApi();
await typeInto("auth-email", MEMBER.email);
await page.click('[data-testid="auth-submit"]');
await page.waitForFunction(
  () => !document.querySelector('[data-testid="auth-confirm-password"]') && !!document.querySelector('[data-testid="auth-password"]'),
  { timeout: 15000 },
);
await delay(400);
const passwordStepText = await bodyText();
check(
  "claimed member now gets the password step",
  passwordStepText.includes("Log masuk") && !passwordStepText.includes("Cipta kata laluan"),
  passwordStepText.slice(0, 140),
);
await page.screenshot({ path: `${OUT}/member-password-step-390.png` });
await typeInto("auth-password", MEMBER.password);
await page.click('[data-testid="auth-submit"]');
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 30000 });
await delay(800);
check("member signs in with their chosen password", true);

/* ---------------- 5b. Sign out through the UI (Log keluar row) ---------------- */
const errorsBeforeSignOut = consoleErrors.length;
await page.goto(`${BASE}/tetapan`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="settings-signout"]', { timeout: 20000 });
await delay(500);
await page.click('[data-testid="settings-signout"] > button');
await page.waitForSelector(".page-tetapan__footer .btn--danger", { timeout: 8000 });
await page.screenshot({ path: `${OUT}/settings-signout-confirm-390.png` });
await page.evaluate(() => {
  const confirm = document.querySelector(".page-tetapan__footer .btn--danger");
  confirm?.click();
});
await page.waitForSelector('[data-testid="page-masuk"]', { timeout: 20000 });
await delay(900);
check("UI Log keluar returns to the sign-in card", true);
const errorsDuringSignOut = consoleErrors.slice(errorsBeforeSignOut);
check(
  "no console error during sign-out (no 4xx refetch race)",
  errorsDuringSignOut.length === 0,
  errorsDuringSignOut.slice(0, 3).join(" | "),
);

/* ---------------- 6. Owner removes the member ---------------- */
await typeInto("auth-email", OWNER.email);
await page.click('[data-testid="auth-submit"]');
await page.waitForSelector('[data-testid="auth-password"]', { timeout: 15000 });
await typeInto("auth-password", OWNER.password);
await page.click('[data-testid="auth-submit"]');
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 30000 });
await page.goto(`${BASE}/tetapan`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="settings-user-row"]', { timeout: 20000 });
await delay(400);
const rowsBefore = await page.$$('[data-testid="settings-user-row"]');
await page.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-testid="settings-user-row"]')];
  const memberRow = rows.find((row) => row.textContent?.includes("Aisyah") || row.textContent?.includes("member.flow@"));
  memberRow?.querySelector('[data-testid="settings-remove-user"]')?.click();
});
await page.waitForSelector(".tetapan-user__confirm", { timeout: 8000 });
await page.evaluate(() => {
  const confirm = document.querySelector(".tetapan-user__confirm");
  confirm?.querySelector("button")?.click();
});
await page.waitForFunction(
  (email) =>
    ![...document.querySelectorAll('[data-testid="settings-user-row"]')].some((row) =>
      row.textContent?.includes(email),
    ),
  { timeout: 20000 },
  MEMBER.email,
);
const rowsAfter = await page.$$('[data-testid="settings-user-row"]');
check("owner removes the member from the household", rowsAfter.length === rowsBefore.length - 1, `${rowsBefore.length} -> ${rowsAfter.length}`);
const memberIdentify = await page.evaluate(async (email) => {
  const res = await fetch("/api/auth/identify", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  return res.status;
}, MEMBER.email);
check("removed account can no longer be identified", memberIdentify === 404, String(memberIdentify));
await page.screenshot({ path: `${OUT}/settings-member-removed-390.png` });

/* ---------------- 7. Desktop visual of the sign-in flow ---------------- */
await signOutViaApi();
const desktop = await browser.newPage();
await desktop.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
await desktop.goto(`${BASE}/masuk`, { waitUntil: "networkidle2" });
await desktop.waitForSelector('[data-testid="page-masuk"]', { timeout: 15000 });
await delay(700);
await desktop.screenshot({ path: `${OUT}/signin-email-1440.png` });
const desktopMetrics = await desktop.evaluate(() => ({
  cardWidth: Math.round(document.querySelector(".auth-card")?.getBoundingClientRect().width ?? 0),
  h1: document.querySelectorAll("h1").length,
  hasRegistrationCopy: /Cipta akaun|Akaun pemilik/.test(document.body.innerText),
}));
check(
  "desktop sign-in card fits and never offers registration",
  desktopMetrics.h1 === 1 && desktopMetrics.hasRegistrationCopy === false,
  JSON.stringify(desktopMetrics),
);

/* ---------------- 8. Console + layout hygiene ---------------- */
const hygiene = await page.evaluate(() => ({
  scrollWidth: document.documentElement.scrollWidth,
  innerWidth: window.innerWidth,
  smallTargets: [...document.querySelectorAll("button, a, input, select, textarea")].filter((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && (rect.width < 44 || rect.height < 44);
  }).length,
}));
check("no horizontal overflow", hygiene.scrollWidth <= hygiene.innerWidth + 1, JSON.stringify(hygiene));
check("no sub-44px targets", hygiene.smallTargets === 0, JSON.stringify(hygiene));
// The only expected console noise: the deliberate unknown-e-mail identify 404s.
const unexpectedConsoleErrors = consoleErrors.filter(
  (message) => !/404 \(Not Found\)/.test(message),
);
check(
  "no unexpected console errors across the flow",
  unexpectedConsoleErrors.length === 0,
  unexpectedConsoleErrors.slice(0, 4).join(" | "),
);
check("no page exceptions", pageErrors.length === 0, pageErrors.slice(0, 4).join(" | "));
// Expected aborts: the sign-out/removal mutations are intentionally followed by a hard
// navigation, so Chrome reports the tail of those requests as ERR_ABORTED.
const unexpectedFailedRequests = failedRequests.filter(
  (entry) =>
    !(/ERR_ABORTED/.test(entry) && /\/api\/(auth\/sign-out|users\/)/.test(entry)),
);
check(
  "no unexpected failed requests",
  unexpectedFailedRequests.length === 0,
  unexpectedFailedRequests.slice(0, 4).join(" | "),
);

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n=== ${results.length - failed.length}/${results.length} auth-flow checks passed ===`);
for (const failure of failed) console.log(`FAILED: ${failure.name} — ${failure.detail}`);
console.log(`artifacts: ${OUT}`);
process.exit(failed.length > 0 ? 1 : 0);
