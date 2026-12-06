#!/usr/bin/env node
/**
 * Ponica design/QA audit — `pnpm qa`.
 *
 * Runs the design-system §12 state matrix against the REAL local app:
 *   build → isolated D1 migrations → wrangler dev (:8791) → API-seeded fixture →
 *   headless Chrome (puppeteer-core) → runtime checks + static audits → artifacts.
 *
 * Exit code: 0 when no FAIL/BLOCKED, 1 otherwise. WARN/SKIP do not fail the build.
 * Every check stores its evidence in scripts/design/artifacts/audit-latest.json.
 */
import fs from "node:fs";
import path from "node:path";
import {
  APP_PORT,
  ARTIFACTS_DIR,
  BASE_URL,
  QA_REPORT_FILE,
  REPO_ROOT,
  SCREENSHOTS_DIR,
  THEMES,
  VIEWPORTS,
  appUrl,
  envFlag,
  envList,
} from "./lib/config.mjs";
import { Artifacts, relFromRepo } from "./lib/artifacts.mjs";
import { launchBrowser, browserVersion, applyViewport, emulateColorScheme } from "./lib/chrome.mjs";
import {
  buildWeb,
  applyMigrations,
  resetQaState,
  distSummary,
  probeServedApp,
  WorkerServer,
} from "./lib/app.mjs";
import { seedQaFixture } from "./lib/api.mjs";
import {
  installCapture,
  gotoAndSettle,
  settlePage,
  collectPageAudit,
  pageAuditChecks,
  collectPwaAudit,
  pwaAuditChecks,
  collectKeyboardAudit,
  keyboardAuditChecks,
  collectReducedMotionAudit,
  reducedMotionChecks,
} from "./lib/page-audit.mjs";
import { buildStates, reachState } from "./lib/states.mjs";
import {
  auditCssSources,
  auditI18n,
  auditManifest,
  auditSecurityHeaders,
} from "./lib/static-audit.mjs";
import { QaResults, printFailures, printSummary, printTable } from "./lib/results.mjs";
import { writeQaReport } from "./lib/report.mjs";
import { readPngSize } from "./lib/png.mjs";

/* ------------------------- required test ids per state ------------------- */
/* frontend-contract §11 — the QA contract. `optional` ids may legitimately render null. */
const STATE_CONTRACT = {
  "hari-ini": {
    required: ["page-hari-ini", "task-list", "batch-list", "activity-list"],
    mustContain: [
      ["task-card", 1],
      ["zero-gap-card", 1],
      ["zero-gap-start", 1],
    ],
    optional: ["push-prompt", "task-action"],
  },
  "sistem-list": {
    required: ["page-sistem", "system-list", "system-create"],
    mustContain: [["system-row", 2]],
    optional: [],
  },
  "system-detail": {
    required: ["page-system-detail", "slot-grid", "system-batch-list", "system-edit", "system-delete"],
    mustContain: [],
    optional: [],
  },
  "batch-detail": {
    required: ["page-batch", "stage-stepper", "ab-topup", "ai-scan", "log-timeline", "batch-menu"],
    mustContain: [["overlap-timeline", 1]],
    optional: ["harvest-confirm"],
  },
  "add-batch-step1": { required: ["page-add-batch", "add-step-1", "add-next"], mustContain: [], optional: [] },
  "add-batch-step2": {
    required: ["page-add-batch", "add-step-2", "add-next", "add-back"],
    mustContain: [["crop-list", 1]],
    optional: ["add-plant"],
  },
  "add-batch-step3": {
    required: ["page-add-batch", "add-step-3", "add-date", "add-submit", "add-back"],
    mustContain: [],
    optional: [],
  },
  tanam: { required: ["page-tanam", "batch-filter"], mustContain: [], optional: [] },
  "tanam-crops": {
    required: ["page-tanam", "crop-list"],
    mustContain: [],
    optional: ["crop-create"],
  },
  tetapan: {
    required: [
      "page-tetapan",
      "settings-language",
      "settings-theme",
      "settings-push",
      "settings-version",
      "settings-signout",
      "settings-users",
      "settings-add-user",
    ],
    mustContain: [["settings-user-row", 1]],
    optional: ["settings-remove-user"],
    absent: ["settings-signups"],
  },
  login: {
    // Invite-only model: the first screen is email-only (no password, no registration,
    // no invite code — the code belongs to the claim step after identify).
    required: ["page-masuk", "auth-email", "auth-submit"],
    mustContain: [],
    optional: ["masuk-language"],
    absent: ["auth-mode-toggle", "auth-password", "auth-confirm-password", "auth-invite-token"],
  },
  "login-password": {
    required: ["page-masuk", "auth-identity", "auth-password", "auth-submit", "auth-back"],
    mustContain: [],
    optional: ["auth-reveal-password"],
    absent: ["auth-email", "auth-confirm-password", "auth-mode-toggle", "auth-invite-token"],
  },
  "login-setup": {
    // Claim step: the single-use owner invite code is required alongside the new password.
    required: [
      "page-masuk",
      "auth-identity",
      "auth-invite-token",
      "auth-password",
      "auth-confirm-password",
      "auth-submit",
      "auth-back",
    ],
    mustContain: [],
    optional: ["auth-reveal-password", "auth-reveal-confirm"],
    absent: ["auth-email", "auth-mode-toggle"],
  },
};

const LOGIN_REQUIRED_AUTH_STATES = [
  "hari-ini",
  "sistem-list",
  "system-detail",
  "batch-detail",
  "add-batch-step1",
  "add-batch-step2",
  "add-batch-step3",
  "tanam",
  "tetapan",
];

/* --------------------------------- helpers ------------------------------- */

function pickViewports() {
  const wanted = envList("QA_VIEWPORTS");
  if (!wanted) return VIEWPORTS;
  return VIEWPORTS.filter((viewport) => wanted.includes(viewport.id));
}

function pickThemes() {
  const wanted = envList("QA_THEMES");
  if (!wanted) return THEMES;
  return THEMES.filter((theme) => wanted.includes(theme));
}

function pickStates(states) {
  const wanted = envList("QA_STATES");
  if (!wanted) return states;
  return states.filter((state) => wanted.includes(state.id));
}

/**
 * The Worker uses `__Host-ponica_session` when the request arrived over HTTPS and the bare
 * `ponica_session` over plain-HTTP local development. Both are valid; QA must never assume
 * only one name.
 */
const SESSION_COOKIE_NAMES = ["ponica_session", "__Host-ponica_session"];

function parseCookie(cookieHeader) {
  if (!cookieHeader) return null;
  const index = cookieHeader.indexOf("=");
  if (index <= 0) return null;
  return { name: cookieHeader.slice(0, index), value: cookieHeader.slice(index + 1) };
}

function scopeOf(state, viewport, theme) {
  return { state: state.id, viewport: viewport.id, theme };
}

async function checkStateContract(page, state, scope) {
  const contract = STATE_CONTRACT[state.id];
  const checks = [];
  if (!contract) return checks;
  const sample = await page.evaluate(
    async ({ required, mustContain, optional, absent }) => {
      const isVisible = (el) => {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
      };
      const one = (testid) => document.querySelector(`[data-testid="${testid}"]`);
      const count = (testid) => document.querySelectorAll(`[data-testid="${testid}"]`).length;
      const result = {};
      for (const testid of required) result[testid] = { present: Boolean(one(testid)), visible: isVisible(one(testid)) };
      for (const [testid] of mustContain) result[testid] = { present: Boolean(one(testid)), visible: isVisible(one(testid)), count: count(testid) };
      for (const testid of optional) result[testid] = { present: Boolean(one(testid)), visible: isVisible(one(testid)), optional: true };
      for (const testid of absent) result[testid] = { present: Boolean(one(testid)), visible: isVisible(one(testid)), absentExpected: true };
      return result;
    },
    {
      required: contract.required,
      mustContain: contract.mustContain,
      optional: contract.optional,
      absent: contract.absent || [],
    },
  );

  const missing = contract.required.filter((testid) => !sample[testid]?.present);
  const hidden = contract.required.filter((testid) => sample[testid]?.present && !sample[testid]?.visible);
  checks.push({
    section: "runtime",
    name: "Required test ids present",
    status: missing.length === 0 && hidden.length === 0 ? "PASS" : "FAIL",
    detail:
      missing.length || hidden.length
        ? `missing: [${missing.join(", ")}] hidden: [${hidden.join(", ")}] (frontend-contract §11)`
        : `${contract.required.length} required test id(s) visible`,
    evidence: sample,
    ...scope,
  });

  for (const [testid, minCount] of contract.mustContain) {
    const entry = sample[testid];
    checks.push({
      section: "runtime",
      name: `Rendered content: ${testid} ≥${minCount}`,
      status: entry?.count >= minCount ? "PASS" : "FAIL",
      detail: `count=${entry?.count ?? 0} visible=${entry?.visible ?? false} (expected ≥${minCount})`,
      evidence: entry || null,
      ...scope,
    });
  }
  const absentIds = contract.absent || [];
  if (absentIds.length > 0) {
    const unexpected = absentIds.filter((testid) => sample[testid]?.present);
    checks.push({
      section: "runtime",
      name: "Removed/absent test ids stay absent",
      status: unexpected.length === 0 ? "PASS" : "FAIL",
      detail:
        unexpected.length === 0
          ? `absent as expected: [${absentIds.join(", ")}]`
          : `unexpectedly present: [${unexpected.join(", ")}] (frontend contract removed these)`,
      evidence: Object.fromEntries(absentIds.map((testid) => [testid, sample[testid] || null])),
      ...scope,
    });
  }
  return checks;
}

function captureChecks(capture, scope) {
  const state = capture.state;
  const checks = [];
  const make = (name, items, detail, formatter) => {
    checks.push({
      section: "runtime",
      name,
      status: items.length === 0 ? "PASS" : "FAIL",
      detail: items.length === 0 ? detail : `${items.length} — ${items.slice(0, 5).map(formatter).join(" | ")}`,
      evidence: items.slice(0, 20),
      ...scope,
    });
  };
  make(
    "Console clean (0 console.error)",
    state.consoleErrors,
    "0 console.error between navigation and end of state",
    (item) => `"${String(item.text).slice(0, 100)}"${item.url ? ` @ ${item.url}` : ""}`,
  );
  make(
    "No page exceptions",
    state.pageErrors,
    "0 uncaught exceptions",
    (item) => `${item.message}`,
  );
  make(
    "No failed requests",
    state.failedRequests,
    "0 failed network requests (ERR_ABORTED excluded)",
    (item) => `${item.method} ${item.url} → ${item.errorText}`,
  );
  make(
    "No HTTP errors",
    state.httpErrors,
    "0 responses with status ≥400",
    (item) => `${item.method} ${item.url} → ${item.status}`,
  );
  return checks;
}

async function auditServedPwaAssets(baseUrl, artifacts) {
  const checks = [];
  const add = (name, status, detail, evidence = null) =>
    checks.push({ section: "static-pwa", name, status, detail, evidence });
  let manifest = null;
  try {
    const response = await fetch(`${baseUrl}/manifest.webmanifest`, { cache: "no-store" });
    manifest = await response.json();
  } catch (error) {
    add("Served manifest fetch", "FAIL", error.message);
    return checks;
  }
  add("Served manifest fetch", "PASS", `name=${manifest.name} display=${manifest.display}`);

  for (const icon of manifest.icons || []) {
    try {
      const response = await fetch(`${baseUrl}${icon.src}`, { cache: "no-store" });
      const buffer = Buffer.from(await response.arrayBuffer());
      const size = readPngSize(buffer);
      const contentType = response.headers.get("content-type") || "";
      const ok =
        response.ok &&
        contentType.includes("image/png") &&
        size &&
        `${size.width}x${size.height}` === icon.sizes;
      add(
        `Served icon ${icon.src}`,
        ok ? "PASS" : "FAIL",
        `HTTP ${response.status} ${contentType} ${size ? `${size.width}x${size.height}` : "not-png"} declared=${icon.sizes}`,
      );
    } catch (error) {
      add(`Served icon ${icon.src}`, "FAIL", error.message);
    }
  }
  for (const shot of manifest.screenshots || []) {
    try {
      const response = await fetch(`${baseUrl}${shot.src}`, { cache: "no-store" });
      const buffer = Buffer.from(await response.arrayBuffer());
      const size = readPngSize(buffer);
      const ok = response.ok && size && `${size.width}x${size.height}` === shot.sizes;
      add(
        `Served screenshot ${shot.src}`,
        ok ? "PASS" : "FAIL",
        `HTTP ${response.status} ${size ? `${size.width}x${size.height}` : "not-png"} declared=${shot.sizes} bytes=${buffer.length}${response.ok ? "" : " — run pnpm qa:e2e to generate install screenshots"}`,
      );
    } catch (error) {
      add(`Served screenshot ${shot.src}`, "FAIL", error.message);
    }
  }
  if (artifacts) artifacts.writeJson("served-manifest.json", manifest);
  return checks;
}

/* ---------------------------------- main --------------------------------- */

async function main() {
  const results = new QaResults("audit");
  const artifacts = new Artifacts(ARTIFACTS_DIR);
  const startedAt = Date.now();
  const viewports = pickViewports();
  const themes = pickThemes();
  const keepState = envFlag("QA_KEEP_STATE");
  const skipBuild = envFlag("QA_NO_BUILD");
  const skipStatic = envFlag("QA_SKIP_STATIC");

  const cleanup = { browser: null, server: null, done: false };
  const runCleanup = async () => {
    if (cleanup.done) return;
    cleanup.done = true;
    try {
      if (cleanup.browser) await cleanup.browser.close().catch(() => {});
    } catch {
      /* ignore */
    }
    try {
      if (cleanup.server) {
        const evidence = await cleanup.server.stop();
        cleanup.server.stopEvidence = evidence;
      }
    } catch (error) {
      console.error(`[qa] server cleanup failed: ${error.message}`);
    }
  };
  const onSignal = async () => {
    console.log("\n[qa] interrupted — cleaning up child processes …");
    await runCleanup();
    process.exit(130);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const meta = {
    baseUrl: BASE_URL,
    node: process.version,
    chrome: null,
    viewports: viewports.map((viewport) => ({ id: viewport.id, width: viewport.width, height: viewport.height, mobile: viewport.mobile })),
    themes,
    states: [],
    fixtureSummary: null,
    ports: { app: APP_PORT },
    artifactsDir: relFromRepo(ARTIFACTS_DIR),
  };
  const screenshots = [];
  let buildInfo = null;
  let migrationsInfo = null;
  let serverInfo = null;
  let fatalBlocker = null;

  try {
    /* 1. Build */
    const dist = distSummary();
    if (skipBuild) {
      results.add({
        section: "build",
        name: "Web build",
        status: dist.index && dist.sw && dist.manifest ? "PASS" : "FAIL",
        detail: `QA_NO_BUILD=1 — reusing apps/web/dist (index=${dist.index} sw=${dist.sw} manifest=${dist.manifest})`,
      });
      buildInfo = { skipped: true, dist };
    } else {
      const build = await buildWeb({ artifacts });
      buildInfo = { ...build, dist: distSummary() };
      results.add({
        section: "build",
        name: "pnpm build",
        status: build.ok ? "PASS" : "FAIL",
        detail: build.ok
          ? `built in ${build.dist ? "dist ready" : "?"}; index=${build.dist.index} sw=${build.dist.sw} manifest=${build.dist.manifest} (log: ${build.logPath})`
          : `exit=${build.code} timedOut=${build.timedOut}; log: ${build.logPath}. Tail: ${String(build.tail || "").split("\n").slice(-6).join(" | ").slice(0, 600)}`,
        evidence: { log: build.logPath, dist: build.dist },
      });
    }

    /* 2. Static audits (source/i18n/manifest) — always run, they need no server. */
    if (!skipStatic) {
      const staticChecks = [
        ...auditCssSources({}),
        ...auditI18n({}),
        ...auditManifest({}),
        ...auditSecurityHeaders({}),
      ];
      results.addMany(staticChecks);
    } else {
      results.add({ section: "static", name: "Static audits", status: "SKIP", detail: "QA_SKIP_STATIC=1" });
    }

    const distReady = distSummary().index;
    if (!distReady) {
      fatalBlocker = "apps/web/dist is missing — the app cannot be served without a successful `pnpm build`.";
      results.add({
        section: "runtime",
        name: "Runtime audit available",
        status: "BLOCKED",
        detail: fatalBlocker,
      });
    } else {
      /* 3. Fresh isolated D1 state + migrations. */
      if (!keepState) {
        resetQaState({ artifacts });
        results.add({
          section: "build",
          name: "Clean QA persistence state",
          status: "PASS",
          detail: "removed apps/worker/.wrangler/qa-state before the run",
        });
      }
      migrationsInfo = await applyMigrations({ artifacts });
      results.add({
        section: "build",
        name: "D1 migrations applied",
        status: migrationsInfo.ok ? "PASS" : "FAIL",
        detail: migrationsInfo.ok
          ? migrationsInfo.noMigrations
            ? "wrangler: no pending migrations"
            : "migrations applied to isolated QA state"
          : `exit=${migrationsInfo.code} log=${migrationsInfo.logPath} tail=${String(migrationsInfo.tail || "").slice(-500)}`,
        evidence: { log: migrationsInfo.logPath },
      });

      if (!migrationsInfo.ok) {
        fatalBlocker = "D1 migrations failed — the worker has no schema, so browser audits are blocked.";
        results.add({ section: "runtime", name: "Runtime audit available", status: "BLOCKED", detail: fatalBlocker });
      } else {
        /* 4. Start the worker. */
        cleanup.server = new WorkerServer({ artifacts });
        try {
          const health = await cleanup.server.start();
          serverInfo = { health, log: relFromRepo(cleanup.server.logPath) };
          results.add({
            section: "served-app",
            name: "Worker dev server healthy",
            status: "PASS",
            detail: `GET /api/health ok=true after ${health.elapsedMs}ms on :${APP_PORT} (DEV_MOCK_AI=1, isolated QA state)`,
          });
        } catch (error) {
          fatalBlocker = `wrangler dev failed to become healthy: ${error.message}`;
          results.add({
            section: "served-app",
            name: "Worker dev server healthy",
            status: "FAIL",
            detail: fatalBlocker,
            evidence: { log: relFromRepo(cleanup.server.logPath), tail: String(error.details?.tail || "").slice(-1200) },
          });
          results.add({ section: "runtime", name: "Runtime audit available", status: "BLOCKED", detail: fatalBlocker });
          cleanup.server = null;
        }

        if (serverInfo) {
          const servedChecks = await probeServedApp({ baseUrl: BASE_URL });
          results.addMany(servedChecks);
          results.addMany(await auditServedPwaAssets(BASE_URL, artifacts));

          /* 5. Seed the fixture over the real API. */
          let fixture = null;
          try {
            const seeded = await seedQaFixture({ baseUrl: BASE_URL, artifacts });
            fixture = { ...seeded, systemName: "Sistem Balkoni QA" };
            meta.fixtureSummary = seeded.steps
              .map((step) => step.detail)
              .join("; ")
              .slice(0, 400);
            results.add({
              section: "fixture",
              name: "API fixture seeded",
              status: "PASS",
              detail: seeded.steps.map((step) => step.detail).join("; "),
              evidence: {
                tasks: seeded.dashboard.tasks?.map((task) => `${task.kind}/${task.state}`),
                zeroGap: seeded.dashboard.zeroGap?.map((item) => `dueNow=${item.dueNow}`),
              },
            });
          } catch (error) {
            fatalBlocker = `API fixture seeding failed: ${error.message}`;
            results.add({
              section: "fixture",
              name: "API fixture seeded",
              status: "FAIL",
              detail: fatalBlocker,
              evidence: { calls: error.calls || null },
            });
            results.add({ section: "runtime", name: "Runtime audit available", status: "BLOCKED", detail: fatalBlocker });
          }

          if (fixture) {
            const states = pickStates(buildStates(fixture));
            meta.states = states.map((state) => ({
              id: state.id,
              label: state.label,
              context: state.context || "main",
              authFlow: Boolean(state.authFlow),
              auditViewports: state.auditViewports || null,
            }));
            results.add({
              section: "fixture",
              name: "Audited state list",
              status: states.length > 0 ? "PASS" : "FAIL",
              detail: `${states.length} state(s): ${states.map((state) => state.id).join(", ")}`,
            });

            /* 6. Browser runs. */
            try {
              cleanup.browser = await launchBrowser();
              meta.chrome = await browserVersion(cleanup.browser);
              meta.executablePath = cleanup.browser.__qaExecutablePath;
              results.add({
                section: "browser",
                name: "Headless Chrome launched",
                status: "PASS",
                detail: `${meta.chrome} at ${meta.executablePath} (puppeteer-core, no download)`,
              });

              const mainContext = await cleanup.browser.createBrowserContext();
              const cookie = parseCookie(fixture.client.cookie);
              results.add({
                section: "browser",
                name: "Session cookie name is a supported variant",
                status: cookie && SESSION_COOKIE_NAMES.includes(cookie.name) ? "PASS" : "FAIL",
                detail: cookie
                  ? `seeded session cookie name="${cookie.name}" (accepted: ${SESSION_COOKIE_NAMES.join(", ")}; https uses the __Host- prefix)`
                  : "no session cookie was captured by the QA API client",
              });
              if (cookie) {
                // A __Host- cookie requires Secure + Path=/ and no Domain; plain-HTTP local
                // dev uses the unprefixed name instead, so inject the matching shape.
                const hostPrefixed = cookie.name.startsWith("__Host-");
                await mainContext.setCookie(
                  hostPrefixed
                    ? {
                        name: cookie.name,
                        value: cookie.value,
                        url: BASE_URL,
                        secure: true,
                        httpOnly: true,
                        sameSite: "Lax",
                      }
                    : {
                        name: cookie.name,
                        value: cookie.value,
                        domain: "127.0.0.1",
                        path: "/",
                        httpOnly: true,
                        sameSite: "Lax",
                      },
                );
              }
              const mainPage = await mainContext.newPage();
              await mainPage.setDefaultTimeout(15_000);
              await mainPage.setDefaultNavigationTimeout(30_000);
              const capture = await installCapture(mainPage);

              // Prove the browser session is authenticated before trusting page audits.
              let authenticated = false;
              try {
                const probe = await gotoAndSettle(mainPage, appUrl("/api/auth/session"), { waitFor: "body" });
                const session = await mainPage.evaluate(() => document.body.innerText);
                authenticated = /"authenticated"\s*:\s*true/.test(session);
                results.add({
                  section: "browser",
                  name: "Browser session authenticated",
                  status: authenticated ? "PASS" : "FAIL",
                  detail: `GET /api/auth/session in browser: ${session.slice(0, 160)}`,
                });
              } catch (error) {
                results.add({ section: "browser", name: "Browser session authenticated", status: "FAIL", detail: error.message });
              }

              if (!authenticated) {
                // Fallback: sign in through the UI once (also exercises the login form).
                try {
                  await gotoAndSettle(mainPage, appUrl("/masuk"), { waitFor: '[data-testid="page-masuk"]' });
                  const fillAuthField = async (testid, value) => {
                    const selector = `[data-testid="${testid}"]`;
                    await mainPage.waitForSelector(selector, { visible: true, timeout: 20_000 });
                    const applied = await mainPage.evaluate(
                      ({ selector: cssSelector, value: nextValue }) => {
                        const field = document.querySelector(cssSelector);
                        if (!field) return null;
                        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
                        if (!setter) return null;
                        field.focus();
                        setter.call(field, nextValue);
                        field.dispatchEvent(new Event("input", { bubbles: true }));
                        field.dispatchEvent(new Event("change", { bubbles: true }));
                        field.blur();
                        return field.value;
                      },
                      { selector, value },
                    );
                    if (applied !== value) throw new Error(`could not fill ${testid}`);
                  };
                  const retryClick = async (selector) => {
                    let lastError = null;
                    for (let attempt = 0; attempt < 6; attempt += 1) {
                      try {
                        await mainPage.click(selector);
                        return;
                      } catch (error) {
                        lastError = error;
                        await new Promise((resolve) => setTimeout(resolve, 150));
                      }
                    }
                    throw new Error(`could not click ${selector}: ${lastError?.message}`);
                  };
                  const fillStable = async (testid, value) => {
                    const deadline = Date.now() + 3_000;
                    while (Date.now() < deadline) {
                      await fillAuthField(testid, value);
                      await new Promise((resolve) => setTimeout(resolve, 170));
                      const settled = await mainPage.evaluate(
                        (selector) => document.querySelector(selector)?.value ?? null,
                        `[data-testid="${testid}"]`,
                      );
                      if (settled === value) return;
                    }
                    throw new Error(`${testid} never became stable`);
                  };
                  await mainPage.waitForSelector('[data-testid="auth-email"]', { visible: true, timeout: 15_000 });
                  await fillStable("auth-email", fixture.account.email);
                  await retryClick('[data-testid="auth-submit"]');
                  await mainPage.waitForSelector('[data-testid="auth-password"]', { visible: true, timeout: 20_000 });
                  await fillStable("auth-password", fixture.account.password);
                  await retryClick('[data-testid="auth-submit"]');
                  await mainPage.waitForSelector('[data-testid="page-hari-ini"]', { visible: true, timeout: 20_000 });
                  authenticated = true;
                  results.add({ section: "browser", name: "UI fallback sign-in", status: "PASS", detail: "signed in through /masuk" });
                } catch (error) {
                  results.add({ section: "browser", name: "UI fallback sign-in", status: "FAIL", detail: error.message });
                }
              }

              if (!authenticated) {
                results.add({ section: "runtime", name: "Runtime audit available", status: "BLOCKED", detail: "browser session could not be authenticated" });
              } else {
                const anonContext = await cleanup.browser.createBrowserContext();
                const runStateAudit = async ({ page, contextName, state, viewport, theme }) => {
                  const scope = { ...scopeOf(state, viewport, theme), context: contextName };
                  capture.reset();
                  const navigation = await gotoAndSettle(page, appUrl(state.path), {
                    waitFor: state.waitFor,
                    timeoutMs: 20_000,
                  });
                  let reached = true;
                  let reachError = null;
                  if (navigation.ok && state.reach) {
                    try {
                      await reachState(page, state, fixture);
                    } catch (error) {
                      reached = false;
                      reachError = error.message;
                    }
                  }
                  await settlePage(page, { timeoutMs: 1_500 });

                  results.add({
                    section: "runtime",
                    name: "State reachable",
                    status: navigation.ok && reached ? "PASS" : "FAIL",
                    detail:
                      navigation.ok && reached
                        ? `${state.path} rendered in ${navigation.elapsedMs}ms${state.reach ? " (interaction path reached)" : ""}`
                        : `navigation=${navigation.navigationError || "ok"} ready=${navigation.readyError || "ok"} reach=${reachError || "ok"} url=${navigation.url}`,
                    evidence: { url: navigation.url, navigation, reachError },
                    ...scope,
                  });

                  if (!navigation.ok || !reached) {
                    await artifacts.screenshot(page, `audit-fail-${state.id}-${viewport.id}-${theme}.png`).catch(() => null);
                    results.addMany(captureChecks(capture, scope));
                    return;
                  }

                  try {
                    const raw = await collectPageAudit(page, { viewport, theme });
                    results.addMany(
                      pageAuditChecks(raw, {
                        stateId: state.id,
                        stateName: state.label,
                        viewport,
                        theme,
                        context: contextName,
                      }),
                    );
                    results.addMany(await checkStateContract(page, state, scope));
                    results.addMany(captureChecks(capture, scope));
                    if (state.screenshot && ["390", "1440"].includes(viewport.id)) {
                      const shot = await artifacts.screenshot(
                        page,
                        `audit-${state.id}-${viewport.id}-${theme}.png`,
                      );
                      screenshots.push({
                        state: state.id,
                        viewport: viewport.id,
                        theme,
                        file: shot.rel,
                        bytes: shot.buffer.length,
                        size: readPngSize(shot.buffer),
                      });
                    }
                  } catch (error) {
                    results.add({
                      section: "runtime",
                      name: "Page audit executed",
                      status: "FAIL",
                      detail: `audit evaluation failed: ${error.message}`,
                      ...scope,
                    });
                    await artifacts.screenshot(page, `audit-error-${state.id}-${viewport.id}-${theme}.png`).catch(() => null);
                  }
                };

                const anonPage = await anonContext.newPage();
                await anonPage.setDefaultTimeout(15_000);
                await anonPage.setDefaultNavigationTimeout(30_000);
                const anonCapture = await installCapture(anonPage);

                for (const theme of themes) {
                  // Theme is a persisted server setting for the signed-in shell.
                  await fixture.client.updateSettings({ theme }).catch((error) => {
                    results.add({
                      section: "browser",
                      name: `Theme set to ${theme}`,
                      status: "FAIL",
                      detail: `PATCH /api/settings theme=${theme} failed: ${error.message}`,
                    });
                  });
                  for (const viewport of viewports) {
                    await applyViewport(mainPage, viewport);
                    await emulateColorScheme(mainPage, theme);
                    for (const state of states) {
                      if (state.context === "anonymous") continue;
                      await runStateAudit({ page: mainPage, contextName: "main", state, viewport, theme });
                      if (state.id === "hari-ini") {
                        // One-off PWA + keyboard + reduced-motion evidence per viewport (light pass).
                        if (theme === "light") {
                          try {
                            const pwaRaw = await collectPwaAudit(mainPage);
                            results.addMany(pwaAuditChecks(pwaRaw));
                            results.add({
                              section: "browser",
                              name: `Keyboard focus audit (${viewport.id})`,
                              status: "PASS",
                              detail: `sampled ${viewport.id}px viewport`,
                            });
                            for (const check of keyboardAuditChecks(await collectKeyboardAudit(mainPage), { viewportId: viewport.id })) {
                              results.add(check);
                            }
                            for (const check of reducedMotionChecks(await collectReducedMotionAudit(mainPage), { viewportId: viewport.id })) {
                              results.add(check);
                            }
                            await emulateColorScheme(mainPage, theme);
                          } catch (error) {
                            results.add({
                              section: "browser",
                              name: `Keyboard/PWA audit (${viewport.id})`,
                              status: "FAIL",
                              detail: error.message,
                            });
                          }
                        }
                      }
                    }
                  }

                  // Anonymous context: the login screen must render logged-out at every viewport.
                  const loginState = states.find((state) => state.context === "anonymous");
                  if (loginState) {
                    await emulateColorScheme(anonPage, theme);
                    for (const viewport of viewports) {
                      await applyViewport(anonPage, viewport);
                      await emulateColorScheme(anonPage, theme);
                      anonCapture.reset();
                      const navigation = await gotoAndSettle(anonPage, appUrl(loginState.path), {
                        waitFor: loginState.waitFor,
                        timeoutMs: 20_000,
                      });
                      const scope = { ...scopeOf(loginState, viewport, theme), context: "anonymous" };
                      results.add({
                        section: "runtime",
                        name: "State reachable",
                        status: navigation.ok ? "PASS" : "FAIL",
                        detail: navigation.ok
                          ? `${loginState.path} rendered logged-out in ${navigation.elapsedMs}ms`
                          : `navigation=${navigation.navigationError || "ok"} ready=${navigation.readyError || "ok"}`,
                        evidence: { url: navigation.url, navigation },
                        ...scope,
                      });
                      results.addMany(captureChecks(anonCapture, scope));
                      if (!navigation.ok) {
                        await artifacts.screenshot(anonPage, `audit-fail-login-${viewport.id}-${theme}.png`).catch(() => null);
                        continue;
                      }
                      try {
                        const raw = await collectPageAudit(anonPage, { viewport, theme });
                        results.addMany(
                          pageAuditChecks(raw, {
                            stateId: loginState.id,
                            stateName: loginState.label,
                            viewport,
                            theme,
                            context: "anonymous",
                          }),
                        );
                        results.addMany(await checkStateContract(anonPage, loginState, scope));
                        if (loginState.screenshot && ["390", "1440"].includes(viewport.id)) {
                          const shot = await artifacts.screenshot(anonPage, `audit-login-${viewport.id}-${theme}.png`);
                          screenshots.push({
                            state: "login",
                            viewport: viewport.id,
                            theme,
                            file: shot.rel,
                            bytes: shot.buffer.length,
                            size: readPngSize(shot.buffer),
                          });
                        }
                      } catch (error) {
                        results.add({
                          section: "runtime",
                          name: "Page audit executed",
                          status: "FAIL",
                          detail: `login audit evaluation failed: ${error.message}`,
                          ...scope,
                        });
                      }
                    }
                  }
                }

                // Invite-only login steps (identify → password / create-password). Audited on
                // a deliberately small viewport subset: /api/auth/identify is rate limited
                // 10/5min per IP+email and the full interactive matrix is covered by e2e.
                const authFlowStates = states.filter((state) => state.authFlow);
                for (const state of authFlowStates) {
                  for (const viewportId of state.auditViewports || ["390"]) {
                    const viewport = viewports.find((item) => item.id === viewportId);
                    if (!viewport) continue;
                    await applyViewport(anonPage, viewport);
                    await emulateColorScheme(anonPage, "light");
                    anonCapture.reset();
                    const navigation = await gotoAndSettle(anonPage, appUrl(state.path), {
                      waitFor: state.waitFor,
                      timeoutMs: 20_000,
                    });
                    let reached = true;
                    let reachError = null;
                    if (navigation.ok) {
                      try {
                        await reachState(anonPage, state, fixture);
                      } catch (error) {
                        reached = false;
                        reachError = error.message;
                      }
                    }
                    const scope = { state: state.id, viewport: viewport.id, theme: "light", context: "anonymous" };
                    results.add({
                      section: "runtime",
                      name: "State reachable",
                      status: navigation.ok && reached ? "PASS" : "FAIL",
                      detail:
                        navigation.ok && reached
                          ? `${state.path} → ${state.label} reached in ${navigation.elapsedMs}ms`
                          : `navigation=${navigation.navigationError || "ok"} ready=${navigation.readyError || "ok"} reach=${reachError || "ok"}`,
                      evidence: { url: navigation.url, navigation, reachError },
                      ...scope,
                    });
                    results.addMany(captureChecks(anonCapture, scope));
                    if (!navigation.ok || !reached) {
                      await artifacts
                        .screenshot(anonPage, `audit-fail-${state.id}-${viewport.id}.png`)
                        .catch(() => null);
                      continue;
                    }
                    try {
                      await settlePage(anonPage, { timeoutMs: 1_500 });
                      const raw = await collectPageAudit(anonPage, { viewport, theme: "light" });
                      results.addMany(
                        pageAuditChecks(raw, {
                          stateId: state.id,
                          stateName: state.label,
                          viewport,
                          theme: "light",
                          context: "anonymous",
                        }),
                      );
                      results.addMany(await checkStateContract(anonPage, state, scope));
                      if (state.screenshot) {
                        const shot = await artifacts.screenshot(anonPage, `audit-${state.id}-${viewport.id}.png`);
                        screenshots.push({
                          state: state.id,
                          viewport: viewport.id,
                          theme: "light",
                          file: shot.rel,
                          bytes: shot.buffer.length,
                          size: readPngSize(shot.buffer),
                        });
                      }
                    } catch (error) {
                      results.add({
                        section: "runtime",
                        name: "Page audit executed",
                        status: "FAIL",
                        detail: `auth-flow audit evaluation failed: ${error.message}`,
                        ...scope,
                      });
                    }
                  }
                }

                // Restore the default theme preference for anything that runs later.
                await fixture.client.updateSettings({ theme: "system" }).catch(() => {});
              }
            } catch (error) {
              fatalBlocker = `Browser audit could not run: ${error.message}`;
              results.add({ section: "runtime", name: "Browser audit available", status: "BLOCKED", detail: fatalBlocker });
            }
          }
        }
      }
    }
  } catch (error) {
    fatalBlocker = fatalBlocker || `Unexpected harness failure: ${error.message}`;
    results.add({ section: "harness", name: "Harness ran to completion", status: "BLOCKED", detail: `${error.message}\n${error.stack || ""}`.slice(0, 1500) });
  } finally {
    await runCleanup();
  }

  if (cleanup.server?.stopEvidence) {
    serverInfo = { ...(serverInfo || {}), stop: cleanup.server.stopEvidence, log: relFromRepo(cleanup.server.logPath) };
    results.add({
      section: "harness",
      name: "Child processes cleaned up",
      status:
        cleanup.server.stopEvidence.portFree && cleanup.server.stopEvidence.sigterm
          ? "PASS"
          : cleanup.server.stopEvidence.alreadyExited
            ? "PASS"
            : "FAIL",
      detail: `SIGTERM=${cleanup.server.stopEvidence.sigterm} SIGKILL=${cleanup.server.stopEvidence.sigkill} port ${APP_PORT} free=${cleanup.server.stopEvidence.portFree}`,
      evidence: cleanup.server.stopEvidence,
    });
  }

  meta.durationMs = Date.now() - startedAt;
  meta.fatalBlocker = fatalBlocker;
  meta.build = buildInfo ? { ok: buildInfo.ok, skipped: buildInfo.skipped || false, log: buildInfo.logPath } : null;
  meta.migrations = migrationsInfo ? { ok: migrationsInfo.ok, log: migrationsInfo.logPath } : null;
  meta.server = serverInfo;

  // Persist evidence first; the report reads these JSON files.
  const auditJson = results.toJSON({ meta, screenshots });
  artifacts.writeJson("audit-latest.json", auditJson);
  artifacts.writeJson("audit-screenshots.json", screenshots);

  let reportInfo = null;
  try {
    // Generate once so the report can record its own write evidence, then again from the
    // final JSON (which now includes the report check) so its counts are complete.
    reportInfo = writeQaReport({ artifacts });
    results.add({
      section: "harness",
      name: "docs/qa-report.md written",
      status: "PASS",
      detail: `${relFromRepo(reportInfo.file)} (${reportInfo.bytes} bytes)`,
      evidence: { file: relFromRepo(reportInfo.file) },
    });
  } catch (error) {
    results.add({
      section: "harness",
      name: "docs/qa-report.md written",
      status: "FAIL",
      detail: `report write failed: ${error.message}`,
    });
  }
  // Rewrite with the final harness checks included, then regenerate the report from it.
  artifacts.writeJson("audit-latest.json", results.toJSON({ meta, screenshots }));
  if (reportInfo) {
    try {
      writeQaReport({ artifacts });
    } catch {
      /* keep the first report if the regeneration fails */
    }
  }

  const summary = results.summary();
  printSummary(results.checks, "QA audit summary");
  const actionable = results.checks.filter((check) => ["build", "served-app", "fixture", "browser", "harness", "pwa", "a11y", "static-css", "static-i18n", "static-manifest", "static-pwa"].includes(check.section));
  if (actionable.length) printTable(actionable, { title: "Static / PWA / infrastructure checks" });
  printFailures(results.checks);
  console.log(`Evidence: ${relFromRepo(artifacts.path("audit-latest.json"))}`);
  console.log(`Report:   ${relFromRepo(QA_REPORT_FILE)}`);
  console.log(`States: ${meta.states.length} × viewports ${viewports.map((viewport) => viewport.id).join("/")} × themes ${themes.join("/")} in ${Math.round(meta.durationMs / 1000)}s`);
  if (fatalBlocker) console.log(`Blocker: ${fatalBlocker}`);

  process.exitCode = summary.FAIL > 0 || summary.BLOCKED > 0 ? 1 : 0;
  return process.exitCode;
}

main().then(
  (code) => {
    // Exit explicitly: browser/child-process pipe handles otherwise keep node alive.
    process.exit(code ?? 0);
  },
  (error) => {
    console.error(`[qa] fatal: ${error.stack || error.message}`);
    process.exit(1);
  },
);
