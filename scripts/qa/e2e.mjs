#!/usr/bin/env node
/**
 * Ponica end-to-end flow proof — `pnpm qa:e2e`.
 *
 * Drives the REAL app in headless Chrome through the full v1 journey:
 * first-run owner account → system → 3-step batch wizard (past start date) →
 * dashboard due task + zero-gap hero → AB top-up → start nursery → stage advance →
 * AI scan (worker DEV_MOCK_AI=1) → harvest → BM↔EN switch → theme switch →
 * delete-confirm cancel. Captures the four PWA install screenshots and writes
 * docs/qa-report.md from the collected evidence.
 *
 * Exit code: 0 when no FAIL/BLOCKED, 1 otherwise.
 */
import fs from "node:fs";
import path from "node:path";
import {
  APP_PORT,
  ARTIFACTS_DIR,
  BASE_URL,
  QA_ACCOUNT,
  QA_REPORT_FILE,
  REPO_ROOT,
  SCREENSHOTS_DIR,
  appUrl,
  envFlag,
} from "./lib/config.mjs";
import { Artifacts, relFromRepo, syncScreenshotsToDist } from "./lib/artifacts.mjs";
import { launchBrowser, browserVersion } from "./lib/chrome.mjs";
import {
  buildWeb,
  applyMigrations,
  resetQaState,
  distSummary,
  probeServedApp,
  WorkerServer,
} from "./lib/app.mjs";
import { collectReducedMotionAudit, installCapture, settlePage } from "./lib/page-audit.mjs";
import { makeLeafPhotoPng, readPngSize } from "./lib/png.mjs";
import { QaResults, printTable, printFailures, printSummary } from "./lib/results.mjs";
import { writeQaReport } from "./lib/report.mjs";
import { addMytDays, ApiClient, mytDateKey } from "./lib/api.mjs";

/* --------------------------------- i18n ---------------------------------- */

function flatten(value, prefix = "", output = new Map()) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, output);
  } else {
    output.set(prefix, value);
  }
  return output;
}

function loadI18n(root) {
  const resources = {};
  for (const lang of ["ms", "en"]) {
    resources[lang] = {};
    const dir = path.join(root, "apps/web/src/i18n/resources", lang);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith(".json")) continue;
      const namespace = path.basename(file, ".json");
      try {
        resources[lang][namespace] = flatten(JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")));
      } catch {
        resources[lang][namespace] = new Map();
      }
    }
  }
  return resources;
}

const I18N = loadI18n(REPO_ROOT);

function translator(lang) {
  return (namespace, key, vars = null) => {
    const value = I18N[lang]?.[namespace]?.get(key);
    if (typeof value !== "string") {
      throw new Error(`i18n key missing: ${lang}:${namespace}:${key}`);
    }
    if (!vars) return value;
    return value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, name) =>
      vars[name] !== undefined ? String(vars[name]) : match,
    );
  };
}

let t = translator("ms");
let tc = translator("ms");

/* -------------------------------- helpers -------------------------------- */

const results = new QaResults("e2e");
const artifacts = new Artifacts(ARTIFACTS_DIR);
const screenshots = { public: [], artifacts: [], verified: null };
const fixture = { account: null, systemId: null, batchId: null };
const meta = {
  baseUrl: BASE_URL,
  node: process.version,
  chrome: null,
  viewports: ["390x844", "1440x900"],
  states: [],
};

class FlowAbort extends Error {}
const cleanup = { browser: null, server: null, done: false };
let currentPage = null;

function addCheck(name, status, detail, evidence = null) {
  return results.add({ section: "e2e", name, status, detail, evidence });
}

async function screenshot(page, name, { public: publish = false } = {}) {
  // The PWA manifest declares CSS-pixel sizes (390x844, 1440x900); a 2x DPR viewport
  // would emit 780x1688. Capture at DPR 1 and restore afterwards.
  const viewport = page.viewport();
  if (viewport && viewport.deviceScaleFactor !== 1) {
    await page.setViewport({ ...viewport, deviceScaleFactor: 1 });
  }
  const buffer = await page.screenshot({ type: "png", fullPage: false, captureBeyondViewport: false });
  if (viewport && viewport.deviceScaleFactor !== 1) {
    await page.setViewport(viewport).catch(() => {});
  }
  const shot = artifacts.writeBuffer(path.join("screenshots", name), buffer);
  const record = {
    name,
    file: relFromRepo(shot),
    bytes: buffer.length,
    size: readPngSize(buffer),
  };
  screenshots.artifacts.push(record);
  if (publish) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SCREENSHOTS_DIR, name), buffer);
    record.publicFile = relFromRepo(path.join(SCREENSHOTS_DIR, name));
    screenshots.public.push(record);
  }
  return record;
}

async function failScreenshot(page, name) {
  try {
    return await screenshot(page, `fail-${name}.png`);
  } catch {
    return null;
  }
}

async function step(name, fn, { critical = false } = {}) {
  const started = Date.now();
  console.log(`[e2e] ${name}`);
  try {
    const outcome = (await fn()) || {};
    console.log(`[e2e]   ✓ ${Date.now() - started}ms`);
    addCheck(name, "PASS", outcome.detail || "", outcome.evidence || null);
    return outcome;
  } catch (error) {
    console.log(`[e2e]   ✗ ${Date.now() - started}ms: ${error.message}`);
    addCheck(name, "FAIL", error.message, {
      stack: String(error.stack || "").split("\n").slice(0, 8).join("\n"),
    });
    if (currentPage) await failScreenshot(currentPage, name.replace(/[^\w]+/g, "-").toLowerCase());
    if (critical) throw new FlowAbort(`${name}: ${error.message}`);
    return null;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** CSS may uppercase labels (e.g. "ANGGARAN PERINGKAT"); compare normalised. */
function includesText(haystack, needle) {
  const normalise = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  return normalise(haystack).includes(normalise(needle));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, { timeoutMs = 15_000, intervalMs = 150, label = "condition" } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}${lastError ? ` (last: ${lastError.message})` : ""}`);
}

async function bodyText(page) {
  return page.evaluate(() => (document.body?.innerText || "").replace(/\s+/g, " ").trim());
}

async function htmlLang(page) {
  return page.evaluate(() => document.documentElement.getAttribute("lang"));
}

async function htmlTheme(page) {
  return page.evaluate(() => document.documentElement.getAttribute("data-theme"));
}

async function pageApi(page, method, pathName, bodyData = undefined) {
  return page.evaluate(
    async ({ method: httpMethod, path: apiPath, body: payload }) => {
      const response = await fetch(apiPath, {
        method: httpMethod,
        headers: payload === undefined ? { accept: "application/json" } : { "content-type": "application/json", accept: "application/json" },
        body: payload === undefined ? undefined : JSON.stringify(payload),
        cache: "no-store",
      });
      let json = null;
      try {
        json = await response.json();
      } catch {
        /* empty body */
      }
      return { status: response.status, json, path: apiPath };
    },
    { method, path: pathName, body: bodyData },
  );
}

async function getApi(page, pathName) {
  const result = await pageApi(page, "GET", pathName);
  assert(result.status === 200, `GET ${pathName} → ${result.status}`);
  return result.json;
}

async function waitForApi(page, pathName, predicate, { timeoutMs = 15_000, label = pathName } = {}) {
  return waitFor(
    async () => {
      const result = await pageApi(page, "GET", pathName);
      if (result.status !== 200) return null;
      return predicate(result.json) || null;
    },
    { timeoutMs, label },
  );
}

async function clickTestId(page, testid) {
  const selector = `[data-testid="${testid}"]`;
  await page.waitForSelector(selector, { visible: true, timeout: 15_000 });
  await page.click(selector);
  return selector;
}

/**
 * Click the first visible element whose text matches one of the patterns, optionally
 * scoped to a root selector (sheet, segmented control, crop grid).
 */
async function clickByText(page, patterns, { root = null, selectors = "button, a, [role=button], [role=radio], [role=tab], label", timeoutMs = 10_000 } = {}) {
  const sources = patterns.map((pattern) => (pattern instanceof RegExp ? pattern.source : pattern));
  const flags = patterns.find((pattern) => pattern instanceof RegExp)?.flags.replace(/[gy]/g, "") || "i";
  const clicked = await waitFor(
    async () =>
      page.evaluate(
        ({ root: rootSelector, selectors: selectorList, sources: patternsList, flags: flagsString }) => {
          const rootEl = rootSelector ? document.querySelector(rootSelector) : document;
          if (!rootEl) return null;
          const patterns = patternsList.map((source) => new RegExp(source, flagsString));
          const candidates = [];
          for (const el of rootEl.querySelectorAll(selectorList)) {
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            if (rect.width <= 0 || rect.height <= 0 || style.display === "none" || style.visibility === "hidden") continue;
            if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") continue;
            if (el.closest("[aria-hidden=\"true\"]")) continue;
            const text = (el.innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
            if (!text) continue;
            for (const pattern of patterns) {
              if (!pattern.test(text)) continue;
              // Exact match wins over "starts with" over "contains": prevents clicking a
              // hidden-behind-sheet empty-state CTA whose label merely contains the target.
              const exact = text.toLowerCase() === pattern.source.toLowerCase();
              const score = exact ? 3 : text.toLowerCase().startsWith(pattern.source.toLowerCase()) ? 2 : 1;
              candidates.push({ el, text, score });
              break;
            }
          }
          if (!candidates.length) return null;
          candidates.sort((a, b) => b.score - a.score);
          const best = candidates[0];
          best.el.click();
          return best.text.slice(0, 100);
        },
        { root: root, selectors, sources, flags },
      ),
    { timeoutMs, label: `clickable text ${patterns.map(String).join(" | ")}` },
  );
  await settlePage(page, { timeoutMs: 1_500 });
  return clicked;
}

async function setInputValue(page, selector, value) {
  const result = await page.evaluate(
    ({ selector: cssSelector, value: nextValue }) => {
      const el = document.querySelector(cssSelector);
      if (!el) return null;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (!setter) return null;
      setter.call(el, nextValue);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.focus();
      return { value: el.value, id: el.id };
    },
    { selector, value },
  );
  assert(result, `input ${selector} not found`);
  return result;
}

async function selectValue(page, selector, value) {
  const result = await page.evaluate(
    ({ selector: cssSelector, value: nextValue }) => {
      const el = document.querySelector(cssSelector);
      if (!el || el.tagName !== "SELECT") return null;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      if (!setter) return null;
      setter.call(el, nextValue);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { value: el.value, options: [...el.options].map((option) => `${option.value}:${option.textContent}`) };
    },
    { selector, value },
  );
  assert(result, `select ${selector} not found`);
  return result;
}

async function goto(page, routePath, waitForTestId = null) {
  currentPage = page;
  await page.goto(appUrl(routePath), { waitUntil: "domcontentloaded", timeout: 30_000 });
  if (waitForTestId) {
    await page.waitForSelector(`[data-testid="${waitForTestId}"]`, { visible: true, timeout: 25_000 });
  }
  await settlePage(page);
  return page.url();
}

/**
 * Wait for a bottom-sheet entrance animation to finish before interacting with controls
 * inside it (the native pass animates the panel 340 ms; clicking mid-animation makes
 * puppeteer's clickable-point math fail).
 */
async function waitSheetSettled(page, { timeoutMs = 8_000 } = {}) {
  // The motion pass drives sheet entrance/snap-back with springs (~0.5 s) — partly CSS
  // animations, partly style writes. Wait for the panel transform to be stable across
  // consecutive samples rather than relying on animation bookkeeping alone.
  const deadline = Date.now() + timeoutMs;
  let previous = null;
  let stableSamples = 0;
  while (Date.now() < deadline) {
    const sample = await page
      .evaluate(() => {
        const panel = document.querySelector('.sheet-backdrop [role="dialog"]');
        if (!panel) return null;
        const animations = typeof panel.getAnimations === "function" ? panel.getAnimations() : [];
        return {
          transform: getComputedStyle(panel).transform,
          running: animations.some((animation) => animation.playState === "running"),
        };
      })
      .catch(() => null);
    if (!sample) break;
    if (!sample.running && sample.transform === previous) {
      stableSamples += 1;
      if (stableSamples >= 3) return;
    } else {
      stableSamples = 0;
    }
    previous = sample.transform;
    await new Promise((resolve) => setTimeout(resolve, 70));
  }
  await new Promise((resolve) => setTimeout(resolve, 120));
}

async function hasTestId(page, testid) {
  return page.evaluate((id) => Boolean(document.querySelector(`[data-testid="${id}"]`)), testid);
}

async function countTestId(page, testid) {
  return page.evaluate((id) => document.querySelectorAll(`[data-testid="${id}"]`).length, testid);
}

/**
 * Fill a controlled React input deterministically.
 *
 * Fast synthetic key events are unreliable on the new login card: it remounts once
 * shortly after the first input event (observed via MutationObserver), which can drop
 * characters or briefly remove the field. We set the value with the native setter
 * (atomic, updates React state) and retry until the value is stable across a short
 * window, then click submit with a retry if a re-render detaches the node mid-click.
 */
async function fillAuthField(page, testid, value) {
  const selector = `[data-testid="${testid}"]`;
  const apply = async () => {
    await page.waitForSelector(selector, { visible: true, timeout: 20_000 });
    return page.evaluate(
      ({ selector: cssSelector, value: nextValue }) => {
        const field = document.querySelector(cssSelector);
        if (!field) return null;
        field.focus();
        const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (!setter) return null;
        setter.call(field, nextValue);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
        field.blur();
        return field.value;
      },
      { selector, value },
    );
  };
  const read = () => page.evaluate((cssSelector) => document.querySelector(cssSelector)?.value ?? null, selector).catch(() => null);
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    await apply();
    await new Promise((resolve) => setTimeout(resolve, 170));
    if ((await read()) === value) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      if ((await read()) === value) return;
    }
  }
  throw new Error(`auth field ${testid} never became stable at ${JSON.stringify(value)} (last=${JSON.stringify(await read())})`);
}

/** Click a control that may be detached by a React re-render mid-click. */
async function retryClick(page, selector) {
  let lastError = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await page.click(selector);
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw new Error(`could not click ${selector}: ${lastError?.message}`);
}

/** Invite-only login step 1 → step 2: email → identify → password → sign in. */
async function signInWithPassword(page, email, password) {
  await goto(page, "/masuk", "page-masuk");
  await fillAuthField(page, "auth-email", email);
  await retryClick(page, '[data-testid="auth-submit"]');
  await page.waitForSelector('[data-testid="auth-password"]', { visible: true, timeout: 20_000 });
  await fillAuthField(page, "auth-password", password);
  await retryClick(page, '[data-testid="auth-submit"]');
  await page.waitForSelector('[data-testid="page-hari-ini"]', { visible: true, timeout: 30_000 });
  await settlePage(page);
}

/** Settings → Log keluar (confirm) → /masuk. */
async function signOut(page) {
  await goto(page, "/tetapan", "page-tetapan");
  await clickByText(page, [t("settings", "signOut.label")], { selectors: "button" });
  await clickByText(page, [t("settings", "signOut.confirm")], { selectors: "button" });
  await page.waitForSelector('[data-testid="page-masuk"]', { visible: true, timeout: 25_000 });
  await settlePage(page);
}

/* ------------------------------- main flow ------------------------------- */

async function main() {
  const startedAt = Date.now();
  const keepState = envFlag("QA_KEEP_STATE");
  const skipBuild = envFlag("QA_NO_BUILD");

  const onSignal = async () => {
    console.log("\n[e2e] interrupted — cleaning up child processes …");
    await runCleanup();
    process.exit(130);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const runCleanup = async () => {
    if (cleanup.done) return;
    cleanup.done = true;
    try {
      if (cleanup.browser) await cleanup.browser.close().catch(() => {});
    } catch {
      /* ignore */
    }
    try {
      if (cleanup.server) cleanup.server.stopEvidence = await cleanup.server.stop();
    } catch (error) {
      console.error(`[e2e] cleanup failed: ${error.message}`);
    }
  };

  let fatalBlocker = null;
  let serverInfo = null;
  let buildInfo = null;
  let migrationsInfo = null;

  try {
    /* ---------- environment ---------- */
    await step("Environment: build + worker + DB", async () => {
      const dist = distSummary();
      if (skipBuild) {
        assert(dist.index, "QA_NO_BUILD=1 but apps/web/dist/index.html is missing");
        buildInfo = { skipped: true };
      } else {
        const build = await buildWeb({ artifacts });
        buildInfo = build;
        assert(build.ok, `pnpm build failed (exit=${build.code}); see ${build.logPath}: ${String(build.tail).split("\n").slice(-8).join(" | ")}`);
      }
      if (!keepState) resetQaState({ artifacts });
      migrationsInfo = await applyMigrations({ artifacts });
      assert(migrationsInfo.ok, `D1 migrations failed (exit=${migrationsInfo.code}); see ${migrationsInfo.logPath}`);
      cleanup.server = new WorkerServer({ artifacts });
      const health = await cleanup.server.start();
      await new Promise((resolve) => setTimeout(resolve, 250));
      return {
        detail: `pnpm build ${skipBuild ? "skipped (reused dist)" : "ok"}; QA D1 state ${keepState ? "kept" : "clean"}; wrangler dev healthy on :${APP_PORT} after ${health.elapsedMs}ms; DEV_MOCK_AI=1`,
        evidence: { build: buildInfo, migrations: migrationsInfo.logPath, server: relFromRepo(cleanup.server.logPath) },
      };
    }, { critical: true });

    const servedChecks = await probeServedApp({ baseUrl: BASE_URL });
    for (const check of servedChecks) results.add({ section: "served-app", ...check });
    const servedFailures = servedChecks.filter((check) => check.status !== "PASS");
    assert(servedFailures.length === 0, `served-app probe failed: ${servedFailures.map((check) => `${check.name}: ${check.detail}`).join("; ")}`);

    cleanup.browser = await launchBrowser();
    meta.chrome = await browserVersion(cleanup.browser);
    results.add({
      section: "e2e",
      name: "Headless Chrome launched",
      status: "PASS",
      detail: `${meta.chrome} at ${cleanup.browser.__qaExecutablePath} (puppeteer-core, no browser download)`,
    });

    const context = await cleanup.browser.createBrowserContext();
    const page = await context.newPage();
    currentPage = page;
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.setDefaultTimeout(20_000);
    await page.setDefaultNavigationTimeout(35_000);
    const capture = await installCapture(page);

    // Capture AI-scan responses as evidence (the mock engine marker + suggested stage).
    let scanResponse = null;
    page.on("response", (response) => {
      if (!response.url().includes("/ai-scan") || response.request().method() !== "POST") return;
      response
        .json()
        .then((json) => {
          scanResponse = json;
        })
        .catch(() => {});
    });

    /* ------------------------- 1. first-run owner account ------------------------- */
    await step(
      "First-run: create owner account through the UI",
      async () => {
        await goto(page, "/masuk", "page-masuk");
        const signUpTitle = t("auth", "signUp.title");
        // Invite-only model: first run (0 users) renders the owner-registration card with a
        // confirm-password field and three setup steps; there is no mode toggle.
        await page.waitForSelector('[data-testid="auth-confirm-password"]', { visible: true, timeout: 25_000 });
        assert(!(await hasTestId(page, "auth-mode-toggle")), "legacy auth-mode-toggle is still rendered");
        const registerText = await bodyText(page);
        assert(includesText(registerText, signUpTitle), `first-run owner registration title "${signUpTitle}" missing`);
        const stepCount = await page.$$eval(".auth-steps li", (items) => items.length).catch(() => 0);
        assert(stepCount === 3, `first-run setup should show 3 steps, got ${stepCount}`);
        const email = `qa-e2e-${Date.now()}@ponica.test`;
        const password = "PonicaE2ePass123!";
        fixture.account = { email, password };
        await fillAuthField(page, "auth-email", email);
        await fillAuthField(page, "auth-password", password);
        await fillAuthField(page, "auth-confirm-password", password);
        await retryClick(page, '[data-testid="auth-submit"]');
        await page.waitForSelector('[data-testid="page-hari-ini"]', { visible: true, timeout: 30_000 });
        const session = await getApi(page, "/api/auth/session");
        assert(session.authenticated === true, "session is not authenticated after first-run sign-up");
        assert(session.user?.isOwner === true, "first registered account is not flagged owner");
        assert(session.user?.status === "active", `owner status=${session.user?.status}, expected active`);
        assert(session.hasUsers === true, "hasUsers should be true after the first account exists");
        return {
          detail: `registered owner ${email} via the first-run card (email+password+confirm, 3 setup steps, no mode toggle); owner=true status=active; session persisted`,
          evidence: { user: session.user, settings: session.settings, stepCount },
        };
      },
      { critical: true },
    );

    /* ------------------------- 2. empty first-run dashboard ------------------------- */
    await step("First-run: empty dashboard state (no systems, no fake data)", async () => {
      await goto(page, "/", "page-hari-ini");
      const text = await bodyText(page);
      const emptyTitle = t("dashboard", "firstRun.title");
      const cta = t("dashboard", "firstRun.cta");
      assert(includesText(text, emptyTitle), `dashboard does not show "${emptyTitle}" on first run. Text: ${text.slice(0, 300)}`);
      assert(includesText(text, cta), `dashboard first-run CTA "${cta}" missing. Text: ${text.slice(0, 300)}`);
      assert((await countTestId(page, "task-card")) === 0, "first-run dashboard shows task cards without data");
      const systems = await getApi(page, "/api/systems");
      assert((systems.systems || []).length === 0, "fresh instance already has systems");
      return { detail: `empty state copy "${emptyTitle}" + CTA "${cta}" visible; GET /api/systems returns 0 systems` };
    });

    /* ------------------------- 3. create system through UI ------------------------- */
    const systemName = "Sistem QA E2E";
    await step(
      "Create system: systems list → create sheet → row appears",
      async () => {
        await goto(page, "/sistem", "page-sistem");
        await clickTestId(page, "system-create");
        await page.waitForSelector("#system-name", { visible: true, timeout: 15_000 });
        await waitSheetSettled(page);
        await setInputValue(page, "#system-name", systemName);
        // Default method Kratky, 4+ slots, 7-day AB interval are contract defaults; leave them.
        const submitText = t("systems", "form.createSubmit");
        const submitSelector = 'button[type="submit"][form="system-create-form"]';
        if (await page.$(submitSelector)) {
          await page.click(submitSelector);
        } else {
          await clickByText(page, [submitText], { selectors: "button" });
        }
        await waitFor(
          async () => {
            const text = await bodyText(page);
            return text.includes(systemName) ? true : null;
          },
          { label: `system row "${systemName}"`, timeoutMs: 20_000 },
        );
        const systems = await getApi(page, "/api/systems");
        const system = (systems.systems || []).find((item) => item.name === systemName);
        assert(system, `created system "${systemName}" not found via GET /api/systems`);
        fixture.systemId = system.id;
        const rowCount = await countTestId(page, "system-row");
        return {
          detail: `system "${systemName}" created (${system.method}, ${system.totalSlots} slots, id=${system.id}); ${rowCount} system row(s) visible`,
          evidence: { systemId: system.id, rowCount },
        };
      },
      { critical: true },
    );

    /* ------------------------- 4. create batch through 3-step wizard ------------------------- */
    const startDate = mytDateKey(addMytDays(Date.now(), -20));
    await step(
      "Batch wizard: 3 steps with a past start date → batch created",
      async () => {
        await goto(page, "/tanam/baharu", "page-add-batch");
        assert(await hasTestId(page, "add-step-1"), "wizard did not start at step 1");
        // Step 1 — system + slot.
        await selectValue(page, "#add-system", fixture.systemId);
        await page.waitForSelector("#add-slots", { timeout: 10_000 }).catch(() => null);
        await clickTestId(page, "add-next");
        await page.waitForSelector('[data-testid="add-step-2"]', { visible: true, timeout: 15_000 });
        // Step 2 — crop + planned next crop (this is what makes the zero-gap schedule real).
        const cropTiles = await page.evaluate(() => {
          const root = document.querySelector('[data-testid="add-plant"]');
          return root ? [...root.querySelectorAll("button")].map((el) => el.innerText.replace(/\s+/g, " ").trim()) : [];
        });
        const clickedCrop = await clickByText(page, [/Kangkung/i], { root: '[data-testid="add-plant"]', selectors: "button" });
        assert(clickedCrop, `Kangkung crop tile not clickable; tiles=${cropTiles.join(", ")}`);
        const nextCropSelect = await page.$("#add-next-crop");
        assert(nextCropSelect, "wizard step 2 has no planned-next-crop select (#add-next-crop)");
        await selectValue(page, "#add-next-crop", "sawi");
        await clickTestId(page, "add-next");
        await page.waitForSelector('[data-testid="add-step-3"]', { visible: true, timeout: 15_000 });
        // Step 3 — past date + visible computed review, then submit.
        await setInputValue(page, "#add-date", startDate);
        await page.waitForSelector(".wb-add-review", { visible: true, timeout: 10_000 });
        const reviewText = await bodyText(page);
        const reviewTitle = t("batch", "add.date.reviewTitle");
        const nextGerminateLabel = t("batch", "add.date.nextGerminateLine");
        assert(includesText(reviewText, reviewTitle), `step 3 review "${reviewTitle}" missing; text: ${reviewText.slice(0, 500)}`);
        assert(includesText(reviewText, nextGerminateLabel), `step 3 review lacks "${nextGerminateLabel}" (zero-gap consequence not shown)`);
        const dateValue = await page.$eval("#add-date", (el) => el.value);
        assert(dateValue === startDate, `date field value is ${dateValue}, expected ${startDate}`);
        // The past date must be allowed but explained.
        const pastNote = t("batch", "add.date.pastNote");
        assert(includesText(reviewText, pastNote), `past-date note "${pastNote}" missing from step 3`);
        await clickTestId(page, "add-submit");
        await page.waitForFunction(
          () => location.pathname.startsWith("/batch/") || Boolean(document.querySelector('[data-testid="page-hari-ini"]')),
          { timeout: 30_000 },
        );
        const url = page.url();
        let batch = null;
        if (url.includes("/batch/")) {
          fixture.batchId = url.split("/batch/")[1].split(/[/?#]/)[0];
          const batchResponse = await getApi(page, `/api/batches/${fixture.batchId}`);
          batch = batchResponse.batch;
        } else {
          const batches = await getApi(page, "/api/batches?status=all");
          batch = (batches.batches || []).find((item) => item.crop?.id === "kangkung");
          fixture.batchId = batch?.id ?? null;
        }
        assert(batch, "batch was not created (no kangkung batch in the API)");
        assert(batch.stage === "germination", `new batch stage=${batch.stage}, expected germination`);
        assert(batch.nextGerminateAt !== null, "batch has no nextGerminateAt — planned next crop was not saved");
        assert(batch.systemId === fixture.systemId, "batch was saved on the wrong system");
        assert(batch.startedAt <= addMytDays(Date.now(), -19), `startedAt=${new Date(batch.startedAt).toISOString()} is not the requested past date`);
        return {
          detail: `wizard steps 1→2→3 completed; past date ${startDate} + past-date note + review (incl. next germination) shown; batch ${batch.id} created (nextGerminateAt=${new Date(batch.nextGerminateAt).toISOString()})`,
          evidence: {
            batchId: batch.id,
            startedAt: batch.startedAt,
            expectedHarvestAt: batch.expectedHarvestAt,
            nextGerminateAt: batch.nextGerminateAt,
            nextCropId: batch.nextCropId,
            reviewSnippet: reviewText.slice(0, 700),
          },
        };
      },
      { critical: true },
    );

    /* ------------------------- 5. dashboard due task + zero-gap hero ------------------------- */
    await step("Dashboard: due/overdue task card + zero-gap hero with 1-tap start", async () => {
      await goto(page, "/", "page-hari-ini");
      const dashboard = await getApi(page, "/api/dashboard");
      assert((dashboard.tasks || []).length >= 1, `dashboard has no due tasks (tasks=${dashboard.tasks?.length})`);
      assert((dashboard.zeroGap || []).some((item) => item.dueNow), "dashboard zeroGap has no dueNow item for the planned succession");
      const taskCards = await countTestId(page, "task-card");
      assert(taskCards >= 1, "no task-card rendered");
      assert(await hasTestId(page, "zero-gap-card"), "zero-gap-card missing");
      assert(await hasTestId(page, "zero-gap-start"), "zero-gap-start CTA missing although germination is due");
      const text = await bodyText(page);
      const overdueLabel = t("common", "status.overdue");
      const dueLabel = t("common", "status.due");
      assert(
        includesText(text, overdueLabel) || includesText(text, dueLabel),
        `dashboard does not print a due/overdue state label (looked for "${overdueLabel}" / "${dueLabel}")`,
      );
      const zeroGap = dashboard.zeroGap.find((item) => item.dueNow);
      return {
        detail: `tasks=${dashboard.tasks.map((task) => `${task.kind}:${task.state}`).join(",")}; zero-gap dueNow (batch ${zeroGap.batchId}, daysRemaining=${zeroGap.daysRemaining}); ${taskCards} task card(s), hero + CTA visible; state label printed`,
        evidence: {
          tasks: dashboard.tasks,
          zeroGap: dashboard.zeroGap,
          textSnippet: text.slice(0, 500),
        },
      };
    });

    /* ---------------- 5b. native interaction regression (task-9) ---------------- */
    await step("Native interactions: route-enter/topbar elevation + sheet Escape/drag/backdrop/scroll-lock/focus-trap", async () => {
      const evidence = {};

      /* -- route-enter + topbar elevation (layout-neutral) -- */
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await goto(page, "/", "page-hari-ini");
      assert(await page.$(".route-enter"), "route-enter wrapper missing from the shell");
      const topbarRest = await page.evaluate(() => {
        const bar = document.querySelector('[data-testid="topbar"]');
        const rect = bar.getBoundingClientRect();
        return { height: Math.round(rect.height * 10) / 10, top: Math.round(rect.top), elevated: bar.classList.contains("is-elevated") };
      });
      assert(!topbarRest.elevated, "topbar is elevated at scroll-top (is-elevated should only appear on scroll)");
      await page.evaluate(() => {
        const main = document.querySelector("#main");
        main.scrollTop = 360;
      });
      await waitFor(
        async () =>
          page.evaluate(() => document.querySelector('[data-testid="topbar"]')?.classList.contains("is-elevated") ?? false),
        { label: "topbar is-elevated after scrolling", timeoutMs: 8_000 },
      );
      const topbarScrolled = await page.evaluate(() => {
        const bar = document.querySelector('[data-testid="topbar"]');
        const rect = bar.getBoundingClientRect();
        return { height: Math.round(rect.height * 10) / 10, top: Math.round(rect.top), elevated: bar.classList.contains("is-elevated") };
      });
      assert(
        Math.abs(topbarScrolled.height - topbarRest.height) <= 0.5 && topbarScrolled.top === topbarRest.top,
        `topbar elevation changed layout: height ${topbarRest.height}→${topbarScrolled.height}, top ${topbarRest.top}→${topbarScrolled.top}`,
      );
      // SPA navigation: route-enter present + main scroller reset to top + elevation cleared.
      await clickTestId(page, "tab-sistem");
      await page.waitForSelector('[data-testid="page-sistem"]', { visible: true, timeout: 15_000 });
      await settlePage(page);
      const afterNav = await page.evaluate(() => {
        const bar = document.querySelector('[data-testid="topbar"]');
        const main = document.querySelector("#main");
        return {
          routeEnter: Boolean(document.querySelector(".route-enter")),
          scrollTop: main.scrollTop,
          elevated: bar.classList.contains("is-elevated"),
        };
      });
      assert(afterNav.routeEnter, "route-enter wrapper missing after SPA navigation");
      assert(afterNav.scrollTop === 0, `main scroller not reset after SPA navigation: scrollTop=${afterNav.scrollTop}`);
      assert(!afterNav.elevated, "topbar still elevated after navigation scroll reset");
      evidence.routeAndTopbar = { rest: topbarRest, scrolled: topbarScrolled, afterNav };

      /* -- toast region: mobile spans the gutter, desktop centres at the bottom -- */
      const mobileToast = await page.evaluate(() => {
        const region = document.querySelector('[data-testid="toast-region"]');
        if (!region) return null;
        const rect = region.getBoundingClientRect();
        return { width: Math.round(rect.width), centerX: Math.round(rect.left + rect.width / 2), bottomGap: Math.round(window.innerHeight - rect.bottom) };
      });
      assert(mobileToast, "toast-region is not rendered");
      evidence.toastRegion = { mobile: mobileToast };

      /* -- sheet interaction regression on a real mobile sheet -- */
      await goto(page, `/batch/${fixture.batchId}`, "page-batch");
      const sheetOpen = () => page.evaluate(() => Boolean(document.querySelector('.sheet-backdrop [role="dialog"]')));
      const openSheet = async () => {
        await clickTestId(page, "ab-topup");
        await page.waitForSelector('.sheet-backdrop [role="dialog"]', { visible: true, timeout: 10_000 });
        // 340 ms iOS entrance + focus timer.
        await waitSheetSettled(page);
        await new Promise((resolve) => setTimeout(resolve, 220));
      };
      const waitSheetClosed = async (label) =>
        waitFor(async () => ((await sheetOpen()) ? null : true), { label, timeoutMs: 10_000 });

      await openSheet();
      const sheetState = await page.evaluate(() => {
        const panel = document.querySelector('.sheet-backdrop [role="dialog"]');
        const main = document.querySelector("#main");
        return {
          ariaModal: panel.getAttribute("aria-modal"),
          labelledBy: panel.getAttribute("aria-labelledby"),
          focusInside: panel.contains(document.activeElement),
          focusTag: document.activeElement?.tagName?.toLowerCase() ?? null,
          mainOverflowY: getComputedStyle(main).overflowY,
          mainScrollTop: main.scrollTop,
          scrimPresent: Boolean(document.querySelector(".sheet-scrim")),
        };
      });
      assert(sheetState.ariaModal === "true", `sheet role dialog aria-modal=${sheetState.ariaModal}`);
      assert(sheetState.labelledBy, "sheet dialog has no aria-labelledby");
      assert(sheetState.focusInside, `focus not moved into the sheet (activeElement=${sheetState.focusTag})`);
      assert(sheetState.mainOverflowY === "hidden", `sheet scroll lock missing: #main overflow-y=${sheetState.mainOverflowY}`);
      // The app main scroller must not move while the sheet is open.
      await page.mouse.move(195, 300);
      await page.mouse.wheel({ deltaY: 500 });
      await new Promise((resolve) => setTimeout(resolve, 150));
      const scrollAfterWheel = await page.evaluate(() => document.querySelector("#main").scrollTop);
      assert(
        scrollAfterWheel === sheetState.mainScrollTop,
        `main scroller moved while sheet open: ${sheetState.mainScrollTop} → ${scrollAfterWheel}`,
      );
      // Focus trap: Tab cycling stays inside the dialog.
      let escapedAt = null;
      for (let index = 0; index < 10; index += 1) {
        await page.keyboard.press("Tab");
        const inside = await page.evaluate(() =>
          document.querySelector('.sheet-backdrop [role="dialog"]')?.contains(document.activeElement),
        );
        if (!inside) {
          escapedAt = index;
          break;
        }
      }
      assert(escapedAt === null, `focus escaped the sheet after ${escapedAt} Tab press(es)`);
      // Escape dismisses and restores focus to the trigger.
      await page.keyboard.press("Escape");
      await waitSheetClosed("sheet Escape close");
      const restoredFocus = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
      assert(restoredFocus === "ab-topup", `focus not restored to the trigger after Escape (activeElement testid=${restoredFocus})`);
      evidence.sheetEscape = { ...sheetState, restoredFocus };

      // Pointer drag from the grabber: >30% down dismisses; mid-drag the panel must stay
      // fully opaque (only the separate scrim layer may fade).
      await openSheet();
      const geometry = await page.evaluate(() => {
        const panel = document.querySelector('.sheet-backdrop [role="dialog"]');
        const grabber = document.querySelector(".sheet-grabber");
        const panelRect = panel.getBoundingClientRect();
        const grabberRect = grabber.getBoundingClientRect();
        return {
          panelHeight: panelRect.height,
          grabberX: grabberRect.x + grabberRect.width / 2,
          grabberY: grabberRect.y + grabberRect.height / 2,
        };
      });
      await page.mouse.move(geometry.grabberX, geometry.grabberY);
      await page.mouse.down();
      const dragDistance = Math.round(geometry.panelHeight * 0.6);
      let midDrag = null;
      for (let index = 1; index <= 12; index += 1) {
        await page.mouse.move(geometry.grabberX, geometry.grabberY + Math.round((dragDistance * index) / 12));
        await new Promise((resolve) => setTimeout(resolve, 16));
        if (index === 8) {
          midDrag = await page.evaluate(() => {
            const panel = document.querySelector('.sheet-backdrop [role="dialog"]');
            let node = panel;
            let minOpacity = 1;
            const near = [];
            while (node && node !== document.body) {
              const opacity = Number.parseFloat(getComputedStyle(node).opacity);
              if (Number.isFinite(opacity)) {
                minOpacity = Math.min(minOpacity, opacity);
                near.push({ tag: node.tagName.toLowerCase(), cls: String(node.className).slice(0, 40), opacity });
              }
              node = node.parentElement;
            }
            const scrim = document.querySelector(".sheet-scrim");
            return {
              minAncestorOpacity: Math.round(minOpacity * 1000) / 1000,
              ancestors: near,
              scrimOpacity: scrim ? Number.parseFloat(getComputedStyle(scrim).opacity) : null,
              panelTransform: getComputedStyle(panel).transform,
            };
          });
          await screenshot(page, "e2e-sheet-mid-drag.png");
        }
      }
      await page.mouse.up();
      assert(midDrag, "mid-drag sample was not captured");
      assert(
        midDrag.minAncestorOpacity >= 0.99,
        `sheet panel visually faded mid-drag: min ancestor opacity=${midDrag.minAncestorOpacity} (expected 1; only .sheet-scrim may fade) — ${JSON.stringify(midDrag.ancestors)}`,
      );
      await waitSheetClosed("sheet drag dismiss");
      evidence.sheetDrag = midDrag;

      // Backdrop press dismisses.
      await openSheet();
      await page.mouse.click(195, 120);
      await waitSheetClosed("sheet backdrop close");
      evidence.sheetBackdrop = true;

      // Reduced motion: the sheet must cross-fade in place (160 ms, opacity-only keyframes)
      // and still be dismissible by Escape.
      await openSheet();
      const reducedRaw = await collectReducedMotionAudit(page);
      const sheetAnimations = (reducedRaw.samples || []).filter((sample) =>
        (sample.names || []).some((name) => /sheet-native/.test(name)),
      );
      assert(
        sheetAnimations.length >= 2,
        `expected .sheet + .sheet-scrim reduced-motion animations, found ${sheetAnimations.length} (${JSON.stringify((reducedRaw.samples || []).map((sample) => sample.selector))})`,
      );
      const reducedSheetEvidence = [];
      for (const sample of sheetAnimations) {
        for (const name of sample.names) {
          const props = reducedRaw.keyframes?.[name]?.props ?? [];
          assert(sample.animationDurationMax <= 0.2 + 1e-6, `${sample.selector} reduced-motion animation ${name} is ${sample.animationDurationMax}s (>200ms)`);
          assert(
            props.length > 0 && props.every((prop) => prop === "opacity"),
            `${sample.selector} reduced-motion keyframes ${name} animate [${props.join(",")}], expected opacity only`,
          );
          reducedSheetEvidence.push({ selector: sample.selector, name, duration: sample.animationDurationMax, props });
        }
      }
      await page.keyboard.press("Escape");
      await waitSheetClosed("reduced-motion sheet Escape close");
      evidence.sheetReducedMotion = reducedSheetEvidence;

      return {
        detail: `route-enter present + main scrollTop reset on SPA nav; topbar elevation layout-neutral (height ${topbarRest.height}px, top ${topbarRest.top}px); sheet: aria-modal + focus moved in + #main overflow hidden (scroll-locked, wheel Δ0) + focus trap 10 Tabs + Escape closes and restores focus to ab-topup + grabber drag >30% dismisses with panel ancestors opaque (min opacity ${midDrag.minAncestorOpacity}, scrim opacity ${midDrag.scrimOpacity?.toFixed(2)}) + backdrop press closes; reduce: ${reducedSheetEvidence.map((item) => `${item.selector} ${item.name} ${Math.round(item.duration * 1000)}ms opacity-only`).join(", ")}`,
        evidence,
      };
    });

    /* ------------------------- 6. install screenshots (light + dark, 390 + 1440) ------------------------- */
    await step("Install screenshots: light+dark at 390×844 and 1440×900", async () => {
      const requiredShots = [
        { name: "mobile-hari-ini.png", width: 390, height: 844, viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, theme: "light" },
        { name: "desktop-hari-ini.png", width: 1440, height: 900, viewport: { width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false }, theme: "light" },
      ];
      const darkShots = [
        { name: "mobile-hari-ini-dark.png", width: 390, height: 844, viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, theme: "dark" },
        { name: "desktop-hari-ini-dark.png", width: 1440, height: 900, viewport: { width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false }, theme: "dark" },
      ];
      const inspect = (shot) => {
        const file = path.join(SCREENSHOTS_DIR, shot.name);
        if (!fs.existsSync(file)) return { ...shot, exists: false, valid: false };
        const buffer = fs.readFileSync(file);
        const size = readPngSize(buffer);
        return {
          ...shot,
          exists: true,
          valid: size?.width === shot.width && size?.height === shot.height,
          size,
          bytes: buffer.length,
          buffer,
        };
      };
      const setTheme = async (theme) => {
        const result = await pageApi(page, "PATCH", "/api/settings", { theme });
        assert(result.status === 200, `PATCH /api/settings theme=${theme} → ${result.status}`);
        await page.evaluate((nextTheme) => {
          try {
            localStorage.setItem("ponica.theme", nextTheme);
          } catch {
            /* ignore */
          }
        }, theme);
      };
      const waitDashboard = async () => {
        await page.waitForSelector('[data-testid="page-hari-ini"]', { visible: true, timeout: 25_000 });
        await page.waitForSelector('[data-testid="zero-gap-card"]', { visible: true, timeout: 15_000 });
        await settlePage(page);
      };

      // Publishable install screenshots may be curated/committed by the Lead. Never
      // overwrite a valid one: validate and keep it; capture only when missing/wrong.
      let required = requiredShots.map(inspect);
      let darks = darkShots.map(inspect);
      const mustCapture = required.filter((shot) => !shot.valid);
      const captured = [];
      if (mustCapture.length > 0) {
        for (const shot of mustCapture) {
          await page.setViewport(shot.viewport);
          await setTheme(shot.theme);
          await goto(page, "/", "page-hari-ini");
          await waitDashboard();
          if (shot.theme === "dark") {
            assert((await htmlTheme(page)) === "dark", "dashboard did not resolve to dark before capture");
          }
          const record = await screenshot(page, shot.name, { public: true });
          assert(record.size?.width === shot.width && record.size?.height === shot.height, `${shot.name} is ${record.size?.width}×${record.size?.height}`);
          captured.push(shot.name);
        }
        required = requiredShots.map(inspect);
        darks = darkShots.map(inspect);
      }
      for (const shot of required) {
        assert(shot.valid, `${shot.name} is missing or not ${shot.width}×${shot.height} even after capture — run pnpm qa:e2e to regenerate`);
      }
      // Dark variants are optional for the manifest; capture them only alongside a capture
      // run or when already present. A curated file is validated, never overwritten.
      const darkToCapture = captured.length > 0 ? darks.filter((shot) => !shot.valid) : [];
      for (const shot of darkToCapture) {
        await page.setViewport(shot.viewport);
        await setTheme(shot.theme);
        await goto(page, "/", "page-hari-ini");
        await waitDashboard();
        await screenshot(page, shot.name, { public: true });
      }
      darks = darkShots.map(inspect);

      // Evidence copy (never modifies the published source): keep artifacts self-contained.
      for (const shot of [...required, ...darks]) {
        if (shot.exists) {
          artifacts.writeBuffer(path.join("screenshots", shot.name), shot.buffer);
          screenshots.artifacts.push({
            name: shot.name,
            file: relFromRepo(path.join(SCREENSHOTS_DIR, shot.name)),
            bytes: shot.bytes,
            size: shot.size,
          });
          screenshots.public.push({
            name: shot.name,
            publicFile: relFromRepo(path.join(SCREENSHOTS_DIR, shot.name)),
            bytes: shot.bytes,
            size: shot.size,
            source: captured.includes(shot.name) ? "captured by qa:e2e" : "kept (existing valid file)",
          });
        }
      }
      assert(required.every((shot) => shot.valid), "required install screenshots are not all valid");

      // Verify the live dashboard state used for the install asset: BM + zero-gap hero.
      await page.setViewport(requiredShots[0].viewport);
      await setTheme("light");
      await goto(page, "/", "page-hari-ini");
      await waitDashboard();
      const heroVisible = await hasTestId(page, "zero-gap-card");
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert(heroVisible, "zero-gap hero is not visible on the dashboard");
      assert(overflow.scrollWidth <= overflow.innerWidth + 1, `dashboard overflows horizontally: scrollWidth=${overflow.scrollWidth} innerWidth=${overflow.innerWidth}`);

      // Ensure the running dist serves the manifest-referenced assets (build copies
      // public/ → dist/, so this is normally already true before the run).
      const synced = syncScreenshotsToDist({
        publicDir: path.join(REPO_ROOT, "apps/web/public"),
        distDir: path.join(REPO_ROOT, "apps/web/dist"),
        names: [...required, ...darks].map((shot) => shot.name),
      });
      const served = [];
      for (const shot of required) {
        try {
          const response = await fetch(`${BASE_URL}/screenshots/${shot.name}`, { cache: "no-store" });
          const buffer = Buffer.from(await response.arrayBuffer());
          served.push({ name: shot.name, status: response.status, size: readPngSize(buffer) });
        } catch (error) {
          served.push({ name: shot.name, status: 0, error: error.message });
        }
      }
      const servedOk = served.every(
        (item) => item.status === 200 && item.size?.width === required.find((shot) => shot.name === item.name)?.width,
      );
      return {
        detail: `${mustCapture.length === 0 ? "kept existing curated install screenshots (not overwritten)" : `captured missing screenshots: ${captured.join(", ")}`}; validated ${required.map((shot) => `${shot.name} ${shot.size?.width}×${shot.size?.height}`).join(", ")}${darks.filter((shot) => shot.valid).length ? `; dark variants valid: ${darks.filter((shot) => shot.valid).map((shot) => shot.name).join(", ")}` : ""}; zero-gap hero visible; no horizontal overflow (${overflow.scrollWidth}≤${overflow.innerWidth}); served from dist: ${servedOk ? "yes" : "NO"}`,
        evidence: {
          captured,
          kept: [...required, ...darks].filter((shot) => shot.exists && !captured.includes(shot.name)).map((shot) => shot.name),
          required: required.map(({ buffer, ...rest }) => rest),
          darks: darks.map(({ buffer, ...rest }) => rest),
          synced,
          served,
          viewportOverflow: overflow,
          heroVisible,
        },
      };
    });

    /* ------------------------- 7. AB top-up via batch detail sheet ------------------------- */
    await step("AB top-up: batch detail sheet reschedules the next AB due date", async () => {
      const before = await getApi(page, `/api/batches/${fixture.batchId}`);
      const beforeDue = before.batch.nextAbDueAt;
      await goto(page, `/batch/${fixture.batchId}`, "page-batch");
      await clickTestId(page, "ab-topup");
      await page.waitForSelector("#batch-ab-amount", { visible: true, timeout: 15_000 });
      await clickByText(page, [t("batch", "ab.confirm")], { selectors: "button" });
      const after = await waitForApi(
        page,
        `/api/batches/${fixture.batchId}`,
        (json) => (json.batch.nextAbDueAt !== beforeDue ? json.batch : null),
        { label: "nextAbDueAt to change after top-up" },
      );
      const logs = await getApi(page, `/api/batches/${fixture.batchId}/logs`);
      assert((logs.logs || []).some((log) => log.logType === "ab_topup"), "no ab_topup log row after topping up");
      return {
        detail: `AB top-up recorded: nextAbDueAt ${beforeDue ? new Date(beforeDue).toISOString() : "null"} → ${after.nextAbDueAt ? new Date(after.nextAbDueAt).toISOString() : "null"}; ab_topup log present; UI sheets closed`,
        evidence: { beforeDue, afterDue: after.nextAbDueAt, logs: logs.logs.slice(0, 5) },
      };
    });

    /* ------------------------- 8. zero-gap start nursery ------------------------- */
    await step("Zero-gap: 1-tap start nursery creates the linked child batch", async () => {
      await goto(page, "/", "page-hari-ini");
      const before = await getApi(page, "/api/dashboard");
      const beforeCount = (before.batches || []).length;
      await clickTestId(page, "zero-gap-start");
      await waitFor(
        async () => {
          const dashboard = await getApi(page, "/api/dashboard");
          if ((dashboard.batches || []).length <= beforeCount) return null;
          const child = (dashboard.batches || []).find((batch) => batch.parentBatchId === fixture.batchId);
          return child || null;
        },
        { label: "linked child batch after start-nursery", timeoutMs: 20_000 },
      );
      const after = await getApi(page, "/api/dashboard");
      const child = after.batches.find((batch) => batch.parentBatchId === fixture.batchId);
      assert(child, "no child batch with parentBatchId set");
      assert(child.systemId === fixture.systemId, "child batch is on the wrong system");
      const zeroGapStillDue = (after.zeroGap || []).some((item) => item.batchId === fixture.batchId && item.dueNow);
      assert(!zeroGapStillDue, "zero-gap item still marked due after the child batch exists");
      await waitFor(
        async () => ((await hasTestId(page, "zero-gap-start")) ? null : true),
        { label: "zero-gap CTA to disappear", timeoutMs: 15_000 },
      );
      const text = await bodyText(page);
      const emptyHero = t("dashboard", "zeroGap.empty.title");
      return {
        detail: `child batch ${child.id} created (parentBatchId=${fixture.batchId}); batches ${beforeCount}→${after.batches.length}; zero-gap no longer due; hero now shows "${emptyHero}"`,
        evidence: { childId: child.id, child, zeroGapAfter: after.zeroGap, textSnippet: text.slice(0, 400) },
      };
    });

    /* ------------------------- 9. stage advance via overflow menu ------------------------- */
    await step("Stage advance: batch menu → Tukar peringkat → stage changes", async () => {
      const before = await getApi(page, `/api/batches/${fixture.batchId}`);
      const beforeStage = before.batch.stage;
      await goto(page, `/batch/${fixture.batchId}`, "page-batch");
      await clickTestId(page, "batch-menu");
      await clickByText(page, [t("batch", "menu.changeStage")], { selectors: "button" });
      await page.waitForFunction(() => Boolean(document.querySelector('[role="dialog"], .sheet')), { timeout: 15_000 }).catch(() => null);
      const confirmText = t("batch", "stageSheet.confirm", { to: "" }).replace(/\s*$/, "").trim();
      await clickByText(page, [new RegExp(confirmText.replace(/\{\{[^}]+\}\}/g, "").trim() || "Tukar ke")], { selectors: "button" });
      const after = await waitForApi(
        page,
        `/api/batches/${fixture.batchId}`,
        (json) => (json.batch.stage !== beforeStage ? json.batch : null),
        { label: "batch stage to advance" },
      );
      const expectedNext = { germination: "seedling", seedling: "vegetative", vegetative: "ready_to_harvest" };
      assert(after.stage === expectedNext[beforeStage], `advanced to ${after.stage}, expected ${expectedNext[beforeStage]}`);
      const stageLabel = t("common", `stages.${after.stage}`);
      await waitFor(
        async () => ((await bodyText(page)).includes(stageLabel) ? true : null),
        { label: `stepper to print "${stageLabel}"` },
      );
      const logs = await getApi(page, `/api/batches/${fixture.batchId}/logs`);
      assert((logs.logs || []).some((log) => log.logType === "stage_change"), "no stage_change log row");
      return {
        detail: `${beforeStage} → ${after.stage} via batch menu + sheet; stepper prints "${stageLabel}"; stage_change log present`,
        evidence: { beforeStage, afterStage: after.stage, logs: logs.logs.slice(0, 3) },
      };
    });

    /* ------------------------- 10. AI scan with DEV_MOCK_AI ------------------------- */
    await step("AI scan: upload → analyse → result + health + footnote (mock engine)", async () => {
      const uploadShot = artifacts.writeBuffer("qa-scan-upload.png", makeLeafPhotoPng(1024, 768));
      await goto(page, `/batch/${fixture.batchId}`, "page-batch");
      const batchBefore = await getApi(page, `/api/batches/${fixture.batchId}`);
      await clickTestId(page, "ai-scan");
      await page.waitForSelector('[data-testid="page-scan"]', { visible: true, timeout: 20_000 });
      const input = await page.waitForSelector('[data-testid="scan-input"]', { timeout: 15_000 });
      await input.uploadFile(uploadShot);
      // The preview step requires an explicit analyse tap (never auto-uploads silently).
      await clickByText(page, [t("scan", "preview.analyse")], { selectors: "button", timeoutMs: 30_000 });
      await page.waitForSelector('[data-testid="scan-result"]', { visible: true, timeout: 45_000 });
      await waitFor(async () => (scanResponse ? true : null), { label: "POST /ai-scan response", timeoutMs: 15_000 });
      assert(scanResponse?.engine === "mock", `AI scan engine=${scanResponse?.engine}, expected "mock" (DEV_MOCK_AI=1)`);
      const text = await bodyText(page);
      const footnote = t("scan", "result.footnote");
      assert(includesText(text, footnote), `AI result footnote "${footnote}" missing`);
      const healthLabel = t("common", `health.${scanResponse.result.health_status === "needs_attention" ? "needsAttention" : scanResponse.result.health_status}`);
      assert(includesText(text, healthLabel), `AI health badge "${healthLabel}" missing from result`);
      const estimatedLabel = t("scan", "result.estimatedStage");
      assert(includesText(text, estimatedLabel), `estimated stage block "${estimatedLabel}" missing`);
      // Non-destructive: no auto-advance from the AI estimate.
      const batchAfter = await getApi(page, `/api/batches/${fixture.batchId}`);
      assert(batchAfter.batch.stage === batchBefore.batch.stage, "AI scan auto-advanced the batch stage (must be non-destructive)");
      // Stage chip logic: only shown when the AI estimate is the batch's real next stage.
      const chip = await hasTestId(page, "scan-update-stage");
      const nextStageMap = { germination: "seedling", seedling: "vegetative", vegetative: "ready_to_harvest" };
      const shouldOfferChip =
        scanResponse.suggestedStage !== null && scanResponse.suggestedStage === nextStageMap[batchBefore.batch.stage];
      assert(
        chip === shouldOfferChip,
        `stage chip visible=${chip} but suggestedStage=${scanResponse.suggestedStage} nextStage=${nextStageMap[batchBefore.batch.stage]}`,
      );
      await screenshot(page, "e2e-scan-result.png");
      // Photo lightbox regression: scan photo is a button that opens the opaque viewer;
      // Escape closes it and focus returns to the photo button (task-8 spec).
      let lightbox = { opened: false, role: null, closed: false, focusRestored: false };
      if (await page.$("button.wb-scan-photo-btn")) {
        await page.click("button.wb-scan-photo-btn");
        await page.waitForSelector('[data-testid="photo-viewer"]', { visible: true, timeout: 10_000 });
        lightbox.opened = true;
        lightbox.role = await page.$eval('[data-testid="photo-viewer"]', (el) => el.getAttribute("role"));
        await page.keyboard.press("Escape");
        await waitFor(async () => ((await page.$('[data-testid="photo-viewer"]')) ? null : true), {
          label: "photo viewer to close on Escape",
          timeoutMs: 8_000,
        });
        lightbox.closed = true;
        lightbox.focusRestored = await page.evaluate(() =>
          /wb-scan-photo-btn/.test(document.activeElement?.className || ""),
        );
        assert(lightbox.role === "dialog", `photo viewer role=${lightbox.role}, expected dialog`);
        assert(lightbox.focusRestored, "focus was not restored to the scan photo button after Escape");
      } else {
        assert(false, "scan result photo is not a button (lightbox entry point missing)");
      }
      const logs = await getApi(page, `/api/batches/${fixture.batchId}/logs`);
      assert((logs.logs || []).some((log) => log.logType === "ai_scan"), "ai_scan log row not stored");
      await clickTestId(page, "scan-save");
      await page.waitForSelector('[data-testid="page-batch"]', { visible: true, timeout: 20_000 });
      const timelineText = await bodyText(page);
      return {
        detail: `engine=mock, health=${scanResponse.result.health_status}, estimatedStage=${scanResponse.result.estimated_stage}, suggestedStage=${scanResponse.suggestedStage ?? "null"}; photo lightbox opened/Escape-closed with focus restored=${lightbox.focusRestored}; footnote "${footnote}" shown; batch stage unchanged (${batchAfter.batch.stage}); stage chip ${shouldOfferChip ? "offered" : "correctly suppressed (mock estimate equals current stage)"}; ai_scan log stored; returned to batch timeline`,
        evidence: {
          engine: scanResponse.engine,
          result: scanResponse.result,
          suggestedStage: scanResponse.suggestedStage,
          chipVisible: chip,
          timelineHasScan: /Imbas|AI|cadangan/i.test(timelineText),
          lightbox,
        },
      };
    });

    /* ------------------------- 11. harvest with confirmation ------------------------- */
    await step("Harvest: confirm sheet explains freed slots → batch completed + harvest log", async () => {
      await goto(page, `/batch/${fixture.batchId}`, "page-batch");
      const before = await getApi(page, `/api/batches/${fixture.batchId}`);
      await clickTestId(page, "batch-menu");
      await clickByText(page, [t("batch", "menu.harvest")], { selectors: "button" });
      await page.waitForSelector('[data-testid="harvest-confirm"]', { visible: true, timeout: 15_000 });
      const confirmText = await bodyText(page);
      assert(
        includesText(confirmText, t("batch", "harvest.title")),
        `harvest confirmation title "${t("batch", "harvest.title")}" missing`,
      );
      assert(/slot/i.test(confirmText), "harvest confirmation does not explain the freed slots");
      await clickByText(page, [t("batch", "harvest.confirm")], { selectors: "button" });
      const after = await waitForApi(
        page,
        `/api/batches/${fixture.batchId}`,
        (json) => (json.batch.status === "completed" ? json.batch : null),
        { label: "batch status completed after harvest" },
      );
      assert(after.stage === "harvested", `harvested batch stage=${after.stage}`);
      assert(after.slotsUsed === before.batch.slotsUsed, "slotsUsed changed unexpectedly on harvest");
      const logs = await getApi(page, `/api/batches/${fixture.batchId}/logs`);
      assert((logs.logs || []).some((log) => log.logType === "harvest"), "harvest log row missing");
      const text = await bodyText(page);
      const doneLabel = t("common", "status.done");
      return {
        detail: `confirmation named the freed slots; status completed + stage harvested; harvest log present; page shows "${doneLabel}"=${text.includes(doneLabel)}`,
        evidence: { beforeStatus: before.batch.status, afterStatus: after.status, afterStage: after.stage, logs: logs.logs.slice(0, 3) },
      };
    });

    /* ------------------------- 12. language switch BM↔EN ------------------------- */
    await step("Language switch: BM → EN mid-flow (instant + persisted) → back to BM", async () => {
      await goto(page, "/tetapan", "page-tetapan");
      const settingsMs = await bodyText(page);
      const languageTitleMs = t("settings", "language.title");
      assert(includesText(settingsMs, languageTitleMs), `settings page in BM missing "${languageTitleMs}"`);
      await clickByText(page, [t("settings", "language.en")], {
        root: '[data-testid="settings-language"]',
        selectors: "button, label, [role=radio], [role=tab]",
      });
      await waitFor(async () => ((await htmlLang(page)) === "en" ? true : null), { label: "html lang=en" });
      const settingsEn = await bodyText(page);
      const languageTitleEn = translator("en")("settings", "language.title");
      assert(includesText(settingsEn, languageTitleEn), `EN settings missing "${languageTitleEn}"`);
      assert(settingsEn !== settingsMs, "page text did not change after switching to EN");
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="page-tetapan"]', { visible: true, timeout: 25_000 });
      await waitFor(async () => ((await htmlLang(page)) === "en" ? true : null), { label: "html lang=en after reload (persisted)" });
      await clickByText(page, [translator("en")("settings", "language.ms")], {
        root: '[data-testid="settings-language"]',
        selectors: "button, label, [role=radio], [role=tab]",
      });
      await waitFor(async () => ((await htmlLang(page)) === "ms" ? true : null), { label: "html lang back to ms" });
      const text = await bodyText(page);
      return {
        detail: `BM→EN: html lang="en", EN copy "${languageTitleEn}" rendered, persisted across reload; EN→BM: html lang="ms" restored. BM snapshot ${settingsMs.length} chars vs EN ${settingsEn.length} chars`,
        evidence: { msSnippet: settingsMs.slice(0, 220), enSnippet: settingsEn.slice(0, 220), restored: text.includes(languageTitleMs) },
      };
    });

    /* ------------------------- 13. theme switch ------------------------- */
    await step("Theme switch: Gelap → Terang → Sistem via settings segmented control", async () => {
      await goto(page, "/tetapan", "page-tetapan");
      const rootSelector = '[data-testid="settings-theme"]';
      const options = "button, label, [role=radio], [role=tab]";
      const expectTheme = async (expected, label) => {
        await waitFor(
          async () => {
            const theme = await htmlTheme(page);
            if (theme === expected) return true;
            // "Sistem" resolves to light/dark; accept the resolved value when preference is system.
            if (expected === "system" && (theme === "light" || theme === "dark")) return true;
            return null;
          },
          { label: `html[data-theme] for ${label}`, timeoutMs: 10_000 },
        );
        const evidence = await page.evaluate(() => ({
          dataTheme: document.documentElement.getAttribute("data-theme"),
          canvas: getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim(),
          statusBar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute("content") ?? null,
          metas: [...document.querySelectorAll('meta[name="theme-color"]')].map((meta) => meta.getAttribute("content")),
          stored: (() => {
            try {
              return localStorage.getItem("ponica.theme");
            } catch {
              return null;
            }
          })(),
        }));
        return evidence;
      };
      await clickByText(page, [t("settings", "theme.dark")], { root: rootSelector, selectors: options });
      const darkEvidence = await expectTheme("dark", "Gelap");
      // The dark canvas is authored in OKLCH (the shared neutral base); Chrome may
      // serialize the live token as `lab(...)` or `oklch(...)`, so accept the
      // documented neutral base rather than a single serialization.
      const darkCanvasOk =
        /^#0a0a0a$/i.test(darkEvidence.canvas.trim()) || /^(lab\(\s*2\.7|oklch\(\s*14\.5%)/i.test(darkEvidence.canvas.trim());
      assert(
        darkEvidence.dataTheme === "dark" && darkCanvasOk,
        `dark theme not applied: data-theme=${darkEvidence.dataTheme} --canvas=${darkEvidence.canvas}`,
      );
      assert(darkEvidence.statusBar === "black", `iOS status-bar meta=${darkEvidence.statusBar} in dark, expected "black"`);
      await screenshot(page, "e2e-settings-dark.png");
      await clickByText(page, [t("settings", "theme.light")], { root: rootSelector, selectors: options });
      const lightEvidence = await expectTheme("light", "Terang");
      assert(lightEvidence.canvas.toLowerCase() === "#f4f6f8", `light --canvas=${lightEvidence.canvas}`);
      assert(lightEvidence.statusBar === "default", `iOS status-bar meta=${lightEvidence.statusBar} in light, expected "default"`);
      await clickByText(page, [t("settings", "theme.system")], { root: rootSelector, selectors: options });
      const systemEvidence = await expectTheme("system", "Sistem");
      return {
        detail: `Gelap: data-theme=${darkEvidence.dataTheme} canvas=${darkEvidence.canvas} theme-color=${JSON.stringify(darkEvidence.metas)}; Terang: canvas=${lightEvidence.canvas}; Sistem: resolved data-theme=${systemEvidence.dataTheme} (stored=${systemEvidence.stored ?? "null"})`,
        evidence: { dark: darkEvidence, light: lightEvidence, system: systemEvidence },
      };
    });

    /* ------------------------- 14. delete confirm cancel ------------------------- */
    await step("Delete confirm: system delete asks first and Cancel keeps the system", async () => {
      await goto(page, `/sistem/${fixture.systemId}`, "page-system-detail");
      await clickTestId(page, "system-delete");
      await page.waitForSelector('[data-testid="system-delete-confirm"]', { visible: true, timeout: 15_000 });
      const confirmText = await bodyText(page);
      assert(
        includesText(confirmText, t("systems", "detail.delete.confirmTitle").split("{{")[0].trim().slice(0, 20)) ||
          includesText(confirmText, t("systems", "detail.delete.cancel")),
        "delete confirmation copy not shown",
      );
      await clickByText(page, [t("systems", "detail.delete.cancel")], {
        root: ".delete-confirm",
        selectors: "button",
      });
      await waitFor(
        async () => ((await hasTestId(page, "system-delete-confirm")) ? null : true),
        { label: "delete confirmation to close", timeoutMs: 10_000 },
      );
      const system = await pageApi(page, "GET", `/api/systems/${fixture.systemId}`);
      assert(system.status === 200, `system ${fixture.systemId} no longer exists after cancel (status ${system.status})`);
      assert(system.json?.system?.id === fixture.systemId, "GET system returned a different system");
      assert(await hasTestId(page, "system-delete"), "delete action did not return to its initial state");
      return {
        detail: `confirmation ("${t("systems", "detail.delete.confirmTitle", { name: "" }).trim().split("{{")[0].trim()}" heading) shown; Cancel pressed; system ${fixture.systemId} still exists (GET 200) and delete action restored`,
        evidence: { confirmSnippet: confirmText.slice(0, 300), systemStatus: system.status },
      };
    });

    /* ------------------------- 15. console-clean + screenshots + manifest ------------------------- */
    /* ------------------- 12b. invite-only household auth ------------------- */
    await step(
      "Household auth: one-time invite link → token-gated claim → password sign-in → confirmed member removal",
      async () => {
        const memberEmail = `qa-member-${Date.now()}@ponica.test`;
        const memberName = "QA Household Member";
        const memberPassword = "PonicaMemberPass123!";
        fixture.member = { email: memberEmail, name: memberName };

        // Snapshot the owner's household data for the shared-data assertion.
        const ownerDashboard = await getApi(page, "/api/dashboard");
        const ownerSystems = await getApi(page, "/api/systems");
        const ownerBatches = await getApi(page, "/api/batches?status=all");
        const ownerSystemNames = (ownerSystems.systems || []).map((system) => system.name).sort();
        const ownerBatchIds = (ownerBatches.batches || []).map((batch) => batch.id).sort();

        /* 1. Owner provisions the member: the API returns the single-use token exactly once
           and the UI turns it into a shareable claim link that disappears on reload. */
        await goto(page, "/tetapan", "page-tetapan");
        assert(await hasTestId(page, "settings-users"), "owner Tetapan has no settings-users card");
        assert(!(await hasTestId(page, "settings-signups")), "legacy settings-signups toggle is still rendered");
        const rowsBefore = await countTestId(page, "settings-user-row");
        assert(rowsBefore === 1, `fresh household should list only the owner, got ${rowsBefore} row(s)`);
        await clickTestId(page, "settings-add-user");
        await page.waitForSelector('[data-testid="settings-add-user-email"]', { visible: true, timeout: 15_000 });
        await fillAuthField(page, "settings-add-user-email", memberEmail);
        await fillAuthField(page, "settings-add-user-name", memberName);
        await clickTestId(page, "settings-add-user-submit");
        await page.waitForSelector('[data-testid="settings-invite"]', { visible: true, timeout: 20_000 });
        await settlePage(page);

        const inviteLink = await page.$eval(
          '[data-testid="settings-invite-link"]',
          (element) => element.value,
        );
        const inviteUrl = new URL(inviteLink);
        assert(
          inviteUrl.origin === new URL(BASE_URL).origin,
          `invite link origin ${inviteUrl.origin} ≠ ${new URL(BASE_URL).origin}`,
        );
        assert(inviteUrl.pathname === "/masuk", `invite link path ${inviteUrl.pathname}, expected /masuk`);
        assert(
          inviteUrl.searchParams.get("email") === memberEmail,
          `invite link email=${inviteUrl.searchParams.get("email")}`,
        );
        const inviteToken = inviteUrl.searchParams.get("invite") || "";
        assert(inviteToken.length >= 16, `invite link token too short (${inviteToken.length})`);
        assert(/^[\w-]+$/.test(inviteToken), "invite token is not a base64url string");
        const invitePanelText = await page.$eval(
          '[data-testid="settings-invite"]',
          (element) => element.innerText,
        );
        assert(
          includesText(invitePanelText, t("settings", "account.users.inviteShownOnce")),
          "one-time invite note missing from the invite panel",
        );
        assert(await hasTestId(page, "settings-invite-copy"), "invite panel has no copy button");
        assert(await hasTestId(page, "settings-invite-once"), "invite panel has no shown-once notice");
        // Copy must never throw even when the headless browser denies clipboard permission.
        await clickTestId(page, "settings-invite-copy");
        await settlePage(page, { timeoutMs: 500 });

        const usersAfterAdd = await getApi(page, "/api/users");
        const invitedMember = (usersAfterAdd.users || []).find((user) => user.email === memberEmail);
        assert(invitedMember, "GET /api/users does not include the provisioned member");
        assert(invitedMember.isOwner === false, "provisioned member is flagged owner");
        assert(
          invitedMember.status === "invited",
          `provisioned member status=${invitedMember.status}, expected invited`,
        );
        assert((usersAfterAdd.users || []).length === 2, `GET /api/users length=${usersAfterAdd.users?.length}, expected 2`);
        for (const fieldName of ["inviteToken", "inviteTokenHash", "inviteExpiresAt"]) {
          assert(!(fieldName in invitedMember), `GET /api/users leaks the one-time ${fieldName}`);
        }
        const afterAddText = await bodyText(page);
        assert(includesText(afterAddText, memberEmail), "new member email not shown in the users list");
        assert(
          includesText(afterAddText, t("settings", "account.users.statusInvited")),
          `new member is not labelled "${t("settings", "account.users.statusInvited")}"`,
        );

        // Shown once: the link lives only in transient component state, never in storage.
        await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 });
        await page.waitForSelector('[data-testid="page-tetapan"]', { visible: true, timeout: 25_000 });
        await settlePage(page);
        assert(
          !(await hasTestId(page, "settings-invite")),
          "invite link is still rendered after a reload (must be shown once)",
        );
        const afterReloadText = await bodyText(page);
        assert(!afterReloadText.includes(inviteToken), "invite token still present in the DOM after reload");
        assert((await countTestId(page, "settings-user-row")) === 2, "member row disappeared after reload");

        /* 2. Sign out: login stays email-only; the claim step always asks for the invite code. */
        await signOut(page);
        assert(!(await hasTestId(page, "auth-mode-toggle")), "registration mode toggle shown when users exist");
        const loginText = await bodyText(page);
        assert(
          !includesText(loginText, t("auth", "signUp.title")),
          `registration copy "${t("auth", "signUp.title")}" shown when users exist`,
        );
        assert(await hasTestId(page, "auth-email"), "login email step missing");
        assert(!(await hasTestId(page, "auth-password")), "password field rendered before identify");
        assert(!(await hasTestId(page, "auth-confirm-password")), "create-password field rendered before identify");
        assert(!(await hasTestId(page, "auth-invite-token")), "invite-code field rendered before identify");

        await fillAuthField(page, "auth-email", memberEmail);
        await retryClick(page, '[data-testid="auth-submit"]');
        await page.waitForSelector('[data-testid="auth-confirm-password"]', { visible: true, timeout: 20_000 });
        const setupText = await bodyText(page);
        assert(
          includesText(setupText, t("auth", "setup.title")),
          `invited member did not land on the create-password step ("${t("auth", "setup.title")}")`,
        );
        assert(await hasTestId(page, "auth-identity"), "identity row missing on the create-password step");
        assert(await hasTestId(page, "auth-invite-token"), "create-password step has no invite-code field");
        const emptyToken = await page.$eval('[data-testid="auth-invite-token"]', (element) => element.value);
        assert(
          emptyToken === "",
          `invite-code field should be empty without a claim link, got ${JSON.stringify(emptyToken)}`,
        );
        const identityText = await page.$eval('[data-testid="auth-identity"]', (element) => element.innerText);
        assert(includesText(identityText, memberEmail), `identity row does not show ${memberEmail}`);
        await fillAuthField(page, "auth-password", memberPassword);
        await fillAuthField(page, "auth-confirm-password", memberPassword);
        await retryClick(page, '[data-testid="auth-submit"]');
        await page.waitForSelector("#auth-invite-token-error", { visible: true, timeout: 10_000 });
        const tokenErrorText = await page.$eval("#auth-invite-token-error", (element) => element.innerText);
        assert(
          includesText(tokenErrorText, t("auth", "errors.inviteTokenRequired")),
          `missing invite-code error; got "${tokenErrorText}"`,
        );
        assert(new URL(page.url()).pathname === "/masuk", `claim without an invite code navigated away (${page.url()})`);
        const anonymousSession = await pageApi(page, "GET", "/api/auth/session");
        assert(
          anonymousSession.json?.authenticated !== true,
          "claim without an invite code authenticated the browser",
        );

        /* 2b. API contract: a wrong invite token cannot claim the account. */
        let wrongTokenStatus = 0;
        try {
          await new ApiClient(BASE_URL).setPassword({
            email: memberEmail,
            password: memberPassword,
            inviteToken: "x".repeat(43),
          });
        } catch (error) {
          wrongTokenStatus = error.status;
        }
        assert(
          wrongTokenStatus === 404,
          `set-password with a wrong invite token → status ${wrongTokenStatus}, expected 404`,
        );

        /* 3. Claim through the shared link: URL params prefill both fields, the token is
           consumed atomically and the claim signs the member straight in. */
        const claimPath = `/masuk?email=${encodeURIComponent(memberEmail)}&invite=${encodeURIComponent(inviteToken)}`;
        await goto(page, claimPath, "page-masuk");
        const prefilledEmail = await page.$eval('[data-testid="auth-email"]', (element) => element.value);
        assert(
          prefilledEmail === memberEmail,
          `claim link did not prefill the email (got ${JSON.stringify(prefilledEmail)})`,
        );
        await retryClick(page, '[data-testid="auth-submit"]');
        await page.waitForSelector('[data-testid="auth-invite-token"]', { visible: true, timeout: 20_000 });
        const prefilledToken = await page.$eval('[data-testid="auth-invite-token"]', (element) => element.value);
        assert(prefilledToken === inviteToken, "claim link did not prefill the invite code");
        await fillAuthField(page, "auth-password", memberPassword);
        await fillAuthField(page, "auth-confirm-password", memberPassword);
        await retryClick(page, '[data-testid="auth-submit"]');
        await page.waitForSelector('[data-testid="page-hari-ini"]', { visible: true, timeout: 30_000 });
        await settlePage(page);
        const memberSession = await getApi(page, "/api/auth/session");
        assert(memberSession.authenticated === true, "member session not authenticated after claiming the invite");
        assert(memberSession.user?.email === memberEmail, `member session email=${memberSession.user?.email}`);
        assert(memberSession.user?.isOwner === false, "member session is flagged owner");
        assert(memberSession.user?.status === "active", `member status=${memberSession.user?.status}, expected active`);
        const memberDashboard = await getApi(page, "/api/dashboard");
        const memberSystems = await getApi(page, "/api/systems");
        const memberBatches = await getApi(page, "/api/batches?status=all");
        const memberSystemNames = (memberSystems.systems || []).map((system) => system.name).sort();
        const memberBatchIds = (memberBatches.batches || []).map((batch) => batch.id).sort();
        assert(
          memberDashboard.systemCount === ownerDashboard.systemCount,
          `member sees ${memberDashboard.systemCount} systems, owner sees ${ownerDashboard.systemCount}`,
        );
        assert(
          JSON.stringify(memberSystemNames) === JSON.stringify(ownerSystemNames),
          `member systems ${JSON.stringify(memberSystemNames)} ≠ owner systems ${JSON.stringify(ownerSystemNames)}`,
        );
        assert(
          JSON.stringify(memberBatchIds) === JSON.stringify(ownerBatchIds),
          "member does not see the same batch ids as the owner (household scoping broken)",
        );
        const memberHomeText = await bodyText(page);
        assert(includesText(memberHomeText, systemName), "member Hari Ini does not show the shared household system");

        /* 3b. Single-use: replaying the consumed token cannot claim or sign in again. */
        let replayStatus = 0;
        try {
          await new ApiClient(BASE_URL).setPassword({
            email: memberEmail,
            password: "PonicaReplayPass123!",
            inviteToken,
          });
        } catch (error) {
          replayStatus = error.status;
        }
        assert(replayStatus === 404, `replayed invite token → status ${replayStatus}, expected 404`);

        /* 4. Member signs out and back in with the chosen password; Tetapan hides user management. */
        await signOut(page);
        await signInWithPassword(page, memberEmail, memberPassword);
        const secondSession = await getApi(page, "/api/auth/session");
        assert(
          secondSession.user?.email === memberEmail && secondSession.user?.isOwner === false,
          "member password sign-in failed",
        );
        await goto(page, "/tetapan", "page-tetapan");
        const memberSettingsText = await bodyText(page);
        assert(
          includesText(memberSettingsText, t("settings", "account.title")),
          `member Tetapan missing "${t("settings", "account.title")}"`,
        );
        assert(!(await hasTestId(page, "settings-users")), "member Tetapan rendered the owner-only users list");
        assert(!(await hasTestId(page, "settings-add-user")), "member Tetapan rendered the owner-only add-user control");

        /* 5. Removal requires a literal JSON confirmation: a bare or wrong-confirm DELETE is
           rejected (and must not remove anything), then the UI confirm removes the member. */
        await signOut(page);
        await signInWithPassword(page, fixture.account.email, fixture.account.password);
        const ownerApi = new ApiClient(BASE_URL);
        await ownerApi.signIn({ email: fixture.account.email, password: fixture.account.password });
        let bareDeleteStatus = 0;
        try {
          await ownerApi.request("DELETE", `/api/users/${invitedMember.id}`);
        } catch (error) {
          bareDeleteStatus = error.status;
        }
        assert(
          bareDeleteStatus === 400,
          `DELETE /api/users/:id without a confirm body → status ${bareDeleteStatus}, expected 400`,
        );
        let wrongConfirmStatus = 0;
        try {
          await ownerApi.request("DELETE", `/api/users/${invitedMember.id}`, { confirm: "delete" });
        } catch (error) {
          wrongConfirmStatus = error.status;
        }
        assert(
          wrongConfirmStatus === 400,
          `DELETE /api/users/:id with confirm="delete" → status ${wrongConfirmStatus}, expected 400`,
        );
        const usersBeforeUiRemoval = await getApi(page, "/api/users");
        assert(
          (usersBeforeUiRemoval.users || []).length === 2,
          "a rejected DELETE removed the member anyway",
        );

        await goto(page, "/tetapan", "page-tetapan");
        await waitFor(
          async () => ((await countTestId(page, "settings-user-row")) === 2 ? true : null),
          { label: "owner + member rows before removal", timeoutMs: 15_000 },
        );
        await clickTestId(page, "settings-remove-user");
        await page.waitForSelector(".settings-confirm", { visible: true, timeout: 15_000 });
        await clickByText(page, [t("settings", "account.users.remove")], {
          root: ".settings-confirm",
          selectors: "button",
        });
        await waitFor(
          async () => ((await countTestId(page, "settings-user-row")) <= 1 ? true : null),
          { label: "member removed from the users list", timeoutMs: 20_000 },
        );
        const usersAfterRemove = await getApi(page, "/api/users");
        assert(
          (usersAfterRemove.users || []).length === 1,
          `GET /api/users length=${usersAfterRemove.users?.length} after removal, expected 1`,
        );
        assert(usersAfterRemove.users[0]?.isOwner === true, "remaining user is not the owner");
        const afterRemoveText = await bodyText(page);
        assert(!includesText(afterRemoveText, memberEmail), "removed member email still rendered in Tetapan");
        // The removed account can no longer be identified (deliberate 404; console noise is
        // accounted for in the console-clean step below).
        const removedIdentify = await pageApi(page, "POST", "/api/auth/identify", { email: memberEmail });
        assert(
          removedIdentify.status === 404,
          `removed member is still identifiable: POST /api/auth/identify → ${removedIdentify.status}`,
        );

        return {
          detail: `owner provisioned ${memberEmail}; POST /api/users returned a one-time invite token that GET /api/users never exposes and Tetapan showed once as ${inviteUrl.pathname}?email=…&invite=… (gone after reload); claim required the invite code (empty code blocked client-side; wrong token 404) and the shared link prefilled email+code; claim activated the member and replay returned ${replayStatus}; member sees the same ${ownerSystemNames.length} systems / ${ownerBatchIds.length} batches as the owner and re-signs-in with the chosen password; removal rejected a bare DELETE (${bareDeleteStatus}) and confirm="delete" (${wrongConfirmStatus}) before the UI confirm removed the member (rows 2→1, GET /api/users=1 owner)`,
          evidence: {
            memberEmail,
            inviteLinkShape: `${inviteUrl.origin}${inviteUrl.pathname}?email=<member>&invite=<redacted>`,
            inviteTokenLength: inviteToken.length,
            invitePanelSnippet: invitePanelText.slice(0, 300),
            usersAfterAdd: usersAfterAdd.users,
            wrongTokenStatus,
            replayStatus,
            bareDeleteStatus,
            wrongConfirmStatus,
            owner: { systemCount: ownerDashboard.systemCount, systems: ownerSystemNames, batches: ownerBatchIds },
            member: { systemCount: memberDashboard.systemCount, systems: memberSystemNames, batches: memberBatchIds },
            identityStep: setupText.slice(0, 260),
            tokenError: tokenErrorText,
            usersAfterRemove: usersAfterRemove.users,
          },
        };
      },
    );

    await step("Console clean: 0 console.error / page exceptions / failed requests across the flow", async () => {
      const state = capture.state;
      // Expected, deliberate noise (not app defects):
      //  - POST /api/auth/identify → 404 for the removed-member probe (asserts account gone);
      //    The browser logs a "failed to load resource" console line for it.
      const isExpectedIdentify = (item) =>
        String(item.url || "").includes("/api/auth/identify") ||
        String(item.text || "").includes("/api/auth/identify");
      const expectedHttp = state.httpErrors.filter(
        (item) => item.url.includes("/api/auth/identify") && item.status === 404,
      );
      const expectedConsole = state.consoleErrors.filter(isExpectedIdentify);
      const errors = [...state.consoleErrors.filter((item) => !isExpectedIdentify(item)), ...state.pageErrors];
      const failed = state.failedRequests;
      const httpErrors = state.httpErrors.filter(
        (item) => !(item.url.includes("/api/auth/identify") && item.status === 404),
      );
      assert(errors.length === 0, `${errors.length} console/page error(s): ${errors.slice(0, 5).map((item) => item.text || item.message).join(" | ")}`);
      assert(failed.length === 0, `${failed.length} failed request(s): ${failed.slice(0, 5).map((item) => `${item.method} ${item.url} ${item.errorText}`).join(" | ")}`);
      assert(httpErrors.length === 0, `${httpErrors.length} unexpected HTTP error(s): ${httpErrors.slice(0, 5).map((item) => `${item.method} ${item.url} ${item.status}`).join(" | ")}`);
      return {
        detail: `0 unexpected console.error, 0 page exceptions, 0 failed requests across the whole flow; ${httpErrors.length} unexpected HTTP ≥400 response(s). Expected/deliberate noise excluded: ${expectedConsole.length} identify-404 console line(s), ${expectedHttp.length} identify-404 HTTP response(s) (removed-member probe)`,
        evidence: { state, expectedNoise: { identify404: expectedHttp, console: expectedConsole } },
      };
    });

    await step("PWA manifest references the captured install screenshots", async () => {
      const manifestPath = path.join(REPO_ROOT, "apps/web/dist/manifest.webmanifest");
      assert(fs.existsSync(manifestPath), "dist/manifest.webmanifest missing");
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const expect = [
        { name: "mobile-hari-ini.png", sizes: "390x844" },
        { name: "desktop-hari-ini.png", sizes: "1440x900" },
      ];
      const verified = [];
      for (const item of expect) {
        const entry = (manifest.screenshots || []).find((shot) => shot.src === `/screenshots/${item.name}`);
        assert(entry, `manifest does not reference /screenshots/${item.name}`);
        assert(entry.sizes === item.sizes, `manifest ${item.name} sizes=${entry.sizes}, expected ${item.sizes}`);
        const file = path.join(SCREENSHOTS_DIR, item.name);
        assert(fs.existsSync(file), `published screenshot ${item.name} missing`);
        const size = readPngSize(fs.readFileSync(file));
        const [declaredWidth, declaredHeight] = entry.sizes.split("x").map(Number);
        assert(
          size?.width === declaredWidth && size?.height === declaredHeight,
          `${item.name} PNG is ${size?.width}×${size?.height}, manifest says ${entry.sizes}`,
        );
        verified.push({ file: relFromRepo(file), sizes: entry.sizes, form_factor: entry.form_factor, label: entry.label });
      }
      screenshots.verified = verified
        .map((item) => `${item.file} ${item.sizes} (${item.form_factor}) referenced as "${item.label}"`)
        .join("; ");
      return {
        detail: `manifest screenshots: ${verified.map((item) => `${item.file} ${item.sizes} ${item.form_factor}`).join("; ")} — files exist with matching PNG dimensions`,
        evidence: { screenshots: manifest.screenshots, verified },
      };
    });

    // Keep manifest screenshot evidence references in the report object.
    screenshots.public.forEach((shot) => {
      const verifiedEntry = (JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "apps/web/dist/manifest.webmanifest"), "utf8")).screenshots || []).find(
        (entry) => entry.src === `/screenshots/${shot.name}`,
      );
      shot.manifestReference = verifiedEntry ? `${verifiedEntry.sizes} ${verifiedEntry.form_factor || ""}`.trim() : null;
      shot.publicUrl = `/screenshots/${shot.name}`;
    });

    meta.fixture = { ...fixture };
    meta.durationMs = Date.now() - startedAt;
  } catch (error) {
    if (error instanceof FlowAbort) {
      fatalBlocker = `Flow aborted at a critical step: ${error.message}`;
      results.add({ section: "e2e", name: "Full flow completed", status: "BLOCKED", detail: fatalBlocker });
    } else {
      fatalBlocker = fatalBlocker || `Unexpected e2e failure: ${error.message}`;
      results.add({
        section: "e2e",
        name: "Harness ran to completion",
        status: "BLOCKED",
        detail: `${error.message}\n${String(error.stack || "").slice(0, 900)}`,
      });
    }
  } finally {
    await runCleanup();
  }

  if (cleanup.server?.stopEvidence) {
    serverInfo = { log: relFromRepo(cleanup.server.logPath), stop: cleanup.server.stopEvidence };
    results.add({
      section: "e2e",
      name: "Child processes cleaned up",
      status: cleanup.server.stopEvidence.portFree ? "PASS" : "FAIL",
      detail: `SIGTERM=${cleanup.server.stopEvidence.sigterm} SIGKILL=${cleanup.server.stopEvidence.sigkill} port ${APP_PORT} free=${cleanup.server.stopEvidence.portFree}`,
      evidence: cleanup.server.stopEvidence,
    });
  }

  meta.fatalBlocker = fatalBlocker;
  meta.build = buildInfo ? { ok: buildInfo.ok ?? true, skipped: Boolean(buildInfo.skipped), log: buildInfo.logPath ?? null } : null;
  meta.migrations = migrationsInfo ? { ok: migrationsInfo.ok, log: migrationsInfo.logPath } : null;
  meta.server = serverInfo;
  meta.finishedAt = new Date().toISOString();

  const e2eJson = results.toJSON({ meta, screenshots });
  artifacts.writeJson("e2e-latest.json", e2eJson);
  artifacts.writeJson("e2e-screenshots.json", screenshots);

  let reportInfo = null;
  try {
    reportInfo = writeQaReport({ artifacts });
    results.add({
      section: "e2e",
      name: "docs/qa-report.md written",
      status: "PASS",
      detail: `${relFromRepo(reportInfo.file)} (${reportInfo.bytes} bytes)`,
      evidence: { file: relFromRepo(reportInfo.file) },
    });
  } catch (error) {
    results.add({
      section: "e2e",
      name: "docs/qa-report.md written",
      status: "FAIL",
      detail: `report write failed: ${error.message}`,
    });
  }
  artifacts.writeJson("e2e-latest.json", results.toJSON({ meta, screenshots }));
  if (reportInfo) {
    try {
      writeQaReport({ artifacts });
    } catch {
      /* keep the first report if the regeneration fails */
    }
  }

  const summary = results.summary();
  printSummary(results.checks, "QA e2e summary");
  printTable(results.checks.filter((check) => check.section !== "e2e"), { title: "Infrastructure / served-app checks" });
  printTable(
    results.checks.filter((check) => check.section === "e2e").map((check) => ({ ...check, status: check.status })),
    { title: "E2E flow proof" },
  );
  printFailures(results.checks);
  console.log(`Screenshots: ${screenshots.public.map((shot) => `${shot.publicFile || shot.name} (${shot.size?.width}×${shot.size?.height})`).join(", ") || "none"}`);
  console.log(`Evidence: ${relFromRepo(artifacts.path("e2e-latest.json"))}`);
  console.log(`Report:   ${relFromRepo(QA_REPORT_FILE)}`);
  if (fatalBlocker) console.log(`Blocker: ${fatalBlocker}`);

  process.exitCode = summary.FAIL > 0 || summary.BLOCKED > 0 ? 1 : 0;
}

main().then(
  () => {
    // Chrome/child-process pipes can keep the event loop alive after a successful run;
    // exit explicitly once all artifacts and the report are written.
    process.exit(process.exitCode ?? 0);
  },
  (error) => {
    console.error(`[e2e] fatal: ${error.stack || error.message}`);
    process.exit(1);
  },
);
