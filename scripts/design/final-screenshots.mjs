/**
 * Final PWA install screenshots (Lead-owned, replaces QA's raw captures with a curated demo state).
 * Captures the manifest screenshots at exactly the declared sizes:
 *   apps/web/public/screenshots/mobile-hari-ini.png   390×844  (narrow)
 *   apps/web/public/screenshots/desktop-hari-ini.png 1440×900 (wide)
 * plus dark variants for docs.
 *
 * Requires a fresh local Worker on :8792 with persistence `.wrangler/screenshot-state`
 * and DEV_MOCK_AI=1 (see run instructions in the command that invokes this).
 */
import { mkdir } from "node:fs/promises";
import puppeteer from "puppeteer-core";

const BASE = "http://127.0.0.1:8792";
const OUT = "/Users/ahmadauf/Documents/GitHub/ponica/apps/web/public/screenshots";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const now = Date.now();
const day = 86_400_000;

await mkdir(OUT, { recursive: true });

/* ---------------- 1. Curated demo data via the real API ---------------- */
let cookie = "";
async function api(method, path, body, form) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload });
  for (const raw of typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : []) {
    const pair = raw.split(";")[0];
    if (pair.startsWith("ponica_session=")) cookie = pair;
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  return json;
}

try {
  await api("POST", "/api/auth/sign-up", {
    email: "demo@ponica.local",
    password: "demo-password-123",
    name: "Aiman",
  });
} catch (error) {
  const message = String(error);
  if (!message.includes("SIGNUPS_LOCKED")) throw error;
  await api("POST", "/api/auth/sign-in", { email: "demo@ponica.local", password: "demo-password-123" });
}
await api("PATCH", "/api/settings", { language: "ms", theme: "system" });

const existing = await api("GET", "/api/systems");
if ((existing.systems ?? []).length === 0) {
  const { system } = await api("POST", "/api/systems", {
    name: "Rak Balkoni",
    method: "kratky",
    totalSlots: 6,
  });

  const batchA = (
    await api("POST", "/api/batches", {
      systemId: system.id,
      cropId: "kangkung",
      nextCropId: "sawi",
      slotsUsed: 2,
      startedAt: now - 20 * day,
    })
  ).batch;

  const batchB = (
    await api("POST", "/api/batches", {
      systemId: system.id,
      cropId: "sawi",
      slotsUsed: 2,
      startedAt: now - 6 * day,
    })
  ).batch;

  // One overdue situation left (sow the succession) + a quiet AB row history.
  await api("POST", `/api/batches/${batchA.id}/ab-topup`, { amountMl: 500, note: "Tambah 500 ml larutan AB" });
  await api("POST", `/api/batches/${batchA.id}/notes`, { note: "Daun baharu kelihatan sihat." });

  // Populate "Aktiviti terkini" with a real AI result (mock engine locally).
  const png = await (await import("node:fs/promises")).readFile(
    "/Users/ahmadauf/Documents/GitHub/ponica/apps/web/public/icons/icon-192.png",
  );
  const scanForm = new FormData();
  scanForm.set("locale", "ms");
  scanForm.set("file", new Blob([png], { type: "image/png" }), "plant.png");
  const scan = await api("POST", `/api/batches/${batchA.id}/ai-scan`, undefined, scanForm);

}
console.log("demo state ready");

/* ---------------- 2. Browser captures ---------------- */
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb", "--hide-scrollbars"],
});

async function signIn(page) {
  await page.goto(`${BASE}/`, { waitUntil: "networkidle2", timeout: 45000 });
  const state = await Promise.race([
    page.waitForSelector('[data-testid="page-masuk"]', { timeout: 20000 }).then(() => "login"),
    page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 }).then(() => "app"),
  ]).catch(() => "unknown");
  if (state === "login") {
    // Invite-only flow: e-mail → identify → password step. Fill React-controlled inputs
    // deterministically (keystroke bursts can be dropped on slow headless runs).
    const fill = async (testid, value) => {
      await page.waitForSelector(`[data-testid="${testid}"]`, { timeout: 20000 });
      await page.evaluate(
        (id, next) => {
          const el = document.querySelector(`[data-testid="${id}"]`);
          if (!(el instanceof HTMLInputElement)) throw new Error(`not an input: ${id}`);
          el.focus();
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(el, next);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        },
        testid,
        value,
      );
      await new Promise((resolve) => setTimeout(resolve, 150));
    };
    await fill("auth-email", "demo@ponica.local");
    await page.click('[data-testid="auth-submit"]');
    await page.waitForSelector('[data-testid="auth-password"]', { timeout: 20000 });
    await fill("auth-password", "demo-password-123");
    await page.click('[data-testid="auth-submit"]');
  }
  await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 30000 });
  await page.waitForNetworkIdle({ timeout: 12000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 900));
}

/** Scroll the app's main region so the zero-gap hero is fully visible, then verify geometry. */
async function frameHero(page, topOffset) {
  const geometry = await page.evaluate(async (offset) => {
    const wrap = document.querySelector(".page-wrap");
    const hero = document.querySelector('[data-testid="zero-gap-card"]');
    const bar = document.querySelector('[data-testid="tabbar"]');
    const barVisible = bar ? bar.getBoundingClientRect().height > 0 && getComputedStyle(bar).display !== "none" : false;
    const heroTop = hero.getBoundingClientRect().top + wrap.scrollTop;
    wrap.scrollTo(0, Math.max(0, heroTop - offset));
    await new Promise((r) => setTimeout(r, 350));
    const rect = hero.getBoundingClientRect();
    return {
      heroTop: Math.round(rect.top),
      heroBottom: Math.round(rect.bottom),
      barTop: barVisible ? Math.round(bar.getBoundingClientRect().top) : null,
      viewport: window.innerHeight,
      h1: [...document.querySelectorAll("h1")].map((h) => h.textContent),
      tasks: document.querySelectorAll('[data-testid="task-card"]').length,
    };
  }, topOffset);
  const fits = geometry.barTop === null
    ? geometry.heroTop >= 0 && geometry.heroBottom <= geometry.viewport
    : geometry.heroTop >= 0 && geometry.heroBottom <= geometry.barTop - 8;
  if (!fits) throw new Error(`hero not framed: ${JSON.stringify(geometry)}`);
  return geometry;
}

// --- mobile light ---
{
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await signIn(page);
  console.log("mobile geometry:", JSON.stringify(await frameHero(page, 58)));
  await page.screenshot({ path: `${OUT}/mobile-hari-ini.png` });
  await page.close();
}

// --- mobile dark ---
{
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await signIn(page);
  await frameHero(page, 58);
  await page.screenshot({ path: `${OUT}/mobile-hari-ini-dark.png` });
  await page.close();
}

// --- desktop light ---
{
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await signIn(page);
  console.log("desktop geometry:", JSON.stringify(await frameHero(page, 300)));
  await page.screenshot({ path: `${OUT}/desktop-hari-ini.png` });
  await page.close();
}

// --- desktop dark ---
{
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await signIn(page);
  await frameHero(page, 300);
  await page.screenshot({ path: `${OUT}/desktop-hari-ini-dark.png` });
  await page.close();
}

await browser.close();
console.log("install screenshots written to", OUT);
