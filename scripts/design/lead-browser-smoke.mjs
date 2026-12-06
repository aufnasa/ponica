/**
 * Lead browser smoke — real Chrome against the local Worker serving the built PWA.
 * Usage: node /tmp/lead-browser-smoke.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import puppeteer from "puppeteer-core";

const BASE = "http://127.0.0.1:8787";
const OUT = "/Users/ahmadauf/Documents/GitHub/ponica/scripts/design/artifacts/lead";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

await mkdir(OUT, { recursive: true });

// Reset the persisted UI language to BM (primary) so screenshots show the default experience.
{
  let cookie = "";
  const signIn = await fetch(`${BASE}/api/auth/sign-in`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "lead@test.local", password: "leadpassword123" }),
  });
  const setCookies = typeof signIn.headers.getSetCookie === "function" ? signIn.headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const pair = raw.split(";")[0];
    if (pair.startsWith("ponica_session=")) cookie = pair;
  }
  await fetch(`${BASE}/api/settings`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ language: "ms", theme: "system" }),
  });

  // Seed a batch that is actually due today: AB overdue, succession nursery due, no child yet.
  const systems = await (await fetch(`${BASE}/api/systems`, { headers: { cookie } })).json();
  const systemId = systems.systems?.[0]?.id;
  if (systemId) {
    const created = await fetch(`${BASE}/api/batches`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        systemId,
        cropId: "kangkung",
        nextCropId: "sawi",
        slotsUsed: 2,
        startedAt: Date.now() - 20 * 86_400_000,
      }),
    });
    const payload = await created.json();
    const seedBatchId = payload?.batch?.id;
    if (seedBatchId) {
      const post = (path, body) =>
        fetch(`${BASE}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie },
          body: JSON.stringify(body),
        });
      await post(`/api/batches/${seedBatchId}/ab-topup`, { note: "Top-up semalam" });
      await post(`/api/batches/${seedBatchId}/notes`, { note: "Daun baharu kelihatan sihat." });
    }
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function evaluateRetry(fn, attempts = 6) {
  for (let i = 1; i <= attempts; i += 1) {
    try {
      return await page.evaluate(fn);
    } catch (error) {
      if (i === attempts) throw error;
      await delay(400);
    }
  }
  return undefined;
}

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
};

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb", "--hide-scrollbars"],
});

const page = await browser.newPage();
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => pageErrors.push(String(err)));
page.on("requestfailed", (req) => {
  const url = req.url();
  if (url.includes("favicon")) return;
  failedRequests.push(`${req.failure()?.errorText ?? "?"} ${url}`);
});

await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

// --- login screen ---
await page.goto(`${BASE}/`, { waitUntil: "networkidle2", timeout: 45000 });
await page.waitForSelector('[data-testid="page-masuk"]', { timeout: 20000 });
check("unauthenticated landing redirects to /masuk", page.url().includes("/masuk"), page.url());
await page.screenshot({ path: `${OUT}/login-mobile.png` });

const loginMetrics = await evaluateRetry(() => {
  const input = document.querySelector("#auth-email, input[type=email]");
  const styles = input ? getComputedStyle(input) : null;
  const html = getComputedStyle(document.documentElement);
  const themeMetas = [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => ({
    media: m.getAttribute("media"),
    content: m.getAttribute("content"),
  }));
  return {
    inputFontSize: styles?.fontSize ?? null,
    tapHighlight: html.getPropertyValue("-webkit-tap-highlight-color"),
    overscroll: html.overscrollBehavior,
    themeMetas,
    lang: document.documentElement.lang,
    h1: document.querySelectorAll("h1").length,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  };
});
check("touch inputs are 16px", loginMetrics.inputFontSize === "16px", JSON.stringify(loginMetrics.inputFontSize));
check("tap highlight transparent", loginMetrics.tapHighlight === "rgba(0, 0, 0, 0)", loginMetrics.tapHighlight);
check("root overscroll none", loginMetrics.overscroll === "none", loginMetrics.overscroll);
check("two theme-color metas", loginMetrics.themeMetas.length === 2, JSON.stringify(loginMetrics.themeMetas));
check("login has exactly one h1", loginMetrics.h1 === 1, String(loginMetrics.h1));
check("no horizontal overflow on login", loginMetrics.scrollWidth <= loginMetrics.innerWidth + 1, `${loginMetrics.scrollWidth}/${loginMetrics.innerWidth}`);

// --- sign in ---
await page.type('[data-testid="auth-email"]', "lead@test.local");
await page.type('[data-testid="auth-password"]', "leadpassword123");
await page.click('[data-testid="auth-submit"]');
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 30000 });
await page.waitForNetworkIdle({ timeout: 12000 }).catch(() => {});
await delay(800);
check("sign-in reaches Hari Ini", page.url().endsWith("/"), page.url());

await page.waitForFunction(() => document.querySelectorAll('[data-testid="task-card"]').length > 0, { timeout: 20000 }).catch(() => {});
const dash = await evaluateRetry(() => ({
  h1: [...document.querySelectorAll("h1")].map((h) => h.textContent),
  tasks: document.querySelectorAll('[data-testid="task-card"]').length,
  zeroGap: document.querySelectorAll('[data-testid="zero-gap-card"]').length,
  zeroGapDue: !!document.querySelector('[data-testid="zero-gap-start"]'),
  batches: document.querySelectorAll('[data-testid="batch-list"] [data-testid="batch-row"], [data-testid="batch-list"] li, [data-testid="batch-list"] a').length,
  tabbarVisible: (() => {
    const el = document.querySelector('[data-testid="tabbar"]');
    return el ? getComputedStyle(el).display !== "none" : false;
  })(),
  topbarVisible: (() => {
    const el = document.querySelector('[data-testid="topbar"]');
    return el ? getComputedStyle(el).display !== "none" : false;
  })(),
  scrollWidth: document.documentElement.scrollWidth,
  innerWidth: window.innerWidth,
  appHeight: document.querySelector(".app") ? getComputedStyle(document.querySelector(".app")).height : null,
  viewportHeight: window.innerHeight,
  tabLabels: [...document.querySelectorAll('[data-testid="tabbar"] a, [data-testid="tabbar"] button')].map((a) => a.textContent?.trim()),
}));
check("dashboard renders h1", dash.h1.length === 1, JSON.stringify(dash.h1));
check("dashboard shows due tasks", dash.tasks > 0, `${dash.tasks} task cards`);
check("zero-gap hero present", dash.zeroGap === 1, `${dash.zeroGap}`);
check("zero-gap start action present when due", dash.zeroGapDue, "zero-gap-start missing");
check("active batches listed", dash.batches > 0, `${dash.batches}`);
check("mobile tabbar visible", dash.tabbarVisible && dash.topbarVisible, JSON.stringify(dash));
check("dashboard no horizontal overflow", dash.scrollWidth <= dash.innerWidth + 1, `${dash.scrollWidth}/${dash.innerWidth}`);
check("app shell uses dynamic viewport height", Math.abs(parseFloat(dash.appHeight ?? "0") - dash.viewportHeight) < 2, `${dash.appHeight} vs ${dash.viewportHeight}`);
await page.screenshot({ path: `${OUT}/hari-ini-mobile.png` });

// --- batch detail ---
const batchHref = await page.evaluate(() => {
  const links = [...document.querySelectorAll('a[href^="/batch/"]')].map((a) => a.getAttribute("href"));
  return links.at(-1) ?? null; // newest batch = the seeded one with a planned next crop
});
if (batchHref) {
  await page.goto(`${BASE}${batchHref}`, { waitUntil: "networkidle2" });
  await page.waitForSelector('[data-testid="page-batch"]', { timeout: 20000 });
  await page.waitForSelector('[data-testid="stage-stepper"], [data-testid="ab-topup"]', { timeout: 20000 }).catch(() => {});
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="log-timeline"] *').length > 1,
    { timeout: 15000 },
  ).catch(() => {});
  await delay(500);
  const batchMetrics = await evaluateRetry(() => ({
    h1: document.querySelectorAll("h1").length,
    stepper: !!document.querySelector('[data-testid="stage-stepper"]'),
    timeline: !!document.querySelector('[data-testid="overlap-timeline"]'),
    logs: document.querySelectorAll('[data-testid="log-timeline"] > *').length,
    footer: !!document.querySelector('[data-testid="ab-topup"]') && !!document.querySelector('[data-testid="ai-scan"]'),
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  check("batch detail renders", batchMetrics.h1 === 1 && batchMetrics.footer, JSON.stringify(batchMetrics));
  check("batch stage stepper present", batchMetrics.stepper, "");
  check("batch overlap timeline present", batchMetrics.timeline, "");
  check("batch logs present", batchMetrics.logs > 0, String(batchMetrics.logs));
  check("batch no horizontal overflow", batchMetrics.scrollWidth <= batchMetrics.innerWidth + 1, `${batchMetrics.scrollWidth}/${batchMetrics.innerWidth}`);
  const footTop = await evaluateRetry(() => {
    const foot = document.querySelector(".wb-batch-foot").getBoundingClientRect();
    const bar = document.querySelector('[data-testid="tabbar"]').getBoundingClientRect();
    return { footBottom: Math.round(foot.bottom), barTop: Math.round(bar.top) };
  });
  check("sticky footer sits flush above the tabbar (top)", Math.abs(footTop.footBottom - footTop.barTop) <= 1, JSON.stringify(footTop));
  await page.evaluate(() => {
    const wrap = document.querySelector(".page-wrap");
    wrap.scrollTo(0, wrap.scrollHeight);
  });
  await delay(400);
  const footBottom = await evaluateRetry(() => {
    const foot = document.querySelector(".wb-batch-foot").getBoundingClientRect();
    const bar = document.querySelector('[data-testid="tabbar"]').getBoundingClientRect();
    return { footBottom: Math.round(foot.bottom), barTop: Math.round(bar.top) };
  });
  check("sticky footer sits flush above the tabbar (max scroll)", Math.abs(footBottom.footBottom - footBottom.barTop) <= 1, JSON.stringify(footBottom));
  const fabOverlap = await evaluateRetry(() => {
    const fab = document.querySelector('[data-testid="quick-add"] .tab-fab').getBoundingClientRect();
    const buttons = [...document.querySelectorAll(".wb-batch-foot button")].map((b) => b.getBoundingClientRect());
    const intersects = (a, b) =>
      !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    return {
      fab: { top: Math.round(fab.top), bottom: Math.round(fab.bottom) },
      buttons: buttons.map((b) => ({ top: Math.round(b.top), bottom: Math.round(b.bottom) })),
      overlaps: buttons.map((b) => intersects(fab, b)),
      clearance: Math.round(fab.top - Math.max(...buttons.map((b) => b.bottom))),
    };
  });
  check("raised +Rekod FAB never overlaps sticky footer buttons", fabOverlap.overlaps.every((o) => !o), JSON.stringify(fabOverlap));
  await page.evaluate(() => {
    const wrap = document.querySelector(".page-wrap");
    wrap.scrollTo(0, wrap.scrollHeight);
  });
  await delay(400);
  const fabOverlapMax = await evaluateRetry(() => {
    const fab = document.querySelector('[data-testid="quick-add"] .tab-fab').getBoundingClientRect();
    const buttons = [...document.querySelectorAll(".wb-batch-foot button")].map((b) => b.getBoundingClientRect());
    const intersects = (a, b) =>
      !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    return buttons.map((b) => intersects(fab, b));
  });
  check("raised +Rekod FAB never overlaps footer buttons at max scroll", fabOverlapMax.every((o) => !o), JSON.stringify(fabOverlapMax));
  await page.screenshot({ path: `${OUT}/batch-detail-mobile-bottom.png` });
  await page.evaluate(() => {
    const wrap = document.querySelector(".page-wrap");
    wrap.scrollTo(0, 0);
  });
  await page.screenshot({ path: `${OUT}/batch-detail-mobile.png` });
} else {
  check("batch link found on dashboard", false, "no /batch/ link");
}

// --- other routes ---
for (const [path, testid] of [
  ["/sistem", "page-sistem"],
  ["/tanam", "page-tanam"],
  ["/tetapan", "page-tetapan"],
]) {
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle2" });
  await page.waitForSelector(`[data-testid="${testid}"]`, { timeout: 20000 });
  const m = await evaluateRetry(() => ({
    h1: document.querySelectorAll("h1").length,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    buttons: [...document.querySelectorAll("button")].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.width < 44;
    }).length,
  }));
  check(`${path} renders with one h1`, m.h1 === 1, String(m.h1));
  check(`${path} no horizontal overflow`, m.scrollWidth <= m.innerWidth + 1, `${m.scrollWidth}/${m.innerWidth}`);
  check(`${path} has no sub-44px visible buttons`, m.buttons === 0, `${m.buttons} small buttons`);
  await page.screenshot({ path: `${OUT}${path.replaceAll("/", "-")}-mobile.png` });
}

// --- language switch (settings) ---
await page.goto(`${BASE}/tetapan`, { waitUntil: "networkidle2" });
const langSwitched = await evaluateRetry(() => {
  const labels = [...document.querySelectorAll("button, [role='radio']")]
    .map((el) => el.textContent?.trim())
    .filter(Boolean);
  return labels.some((l) => l === "English" || l === "EN" || l === "Bahasa Melayu");
});
check("language control present in settings", langSwitched, "no EN/BM language control found");

// --- dark mode (system preference) ---
await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
await page.goto(`${BASE}/`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
const dark = await evaluateRetry(() => ({
  theme: document.documentElement.dataset.theme ?? null,
  bg: getComputedStyle(document.body).backgroundColor,
  meta: [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute("content")),
}));
check("OS dark preference applies dark theme", dark.theme === "dark", JSON.stringify(dark));
await page.screenshot({ path: `${OUT}/hari-ini-mobile-dark.png` });

// --- desktop ---
const desktop = await browser.newPage();
const desktopErrors = [];
desktop.on("console", (msg) => {
  if (msg.type() === "error") desktopErrors.push(msg.text());
});
await desktop.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
await desktop.goto(`${BASE}/`, { waitUntil: "networkidle2" });
await desktop.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
const desktopMetrics = await desktop.evaluate(() => ({
  sidebar: (() => {
    const el = document.querySelector('[data-testid="site-nav"]');
    return el ? getComputedStyle(el).display !== "none" : false;
  })(),
  tabbar: (() => {
    const el = document.querySelector('[data-testid="tabbar"]');
    return el ? getComputedStyle(el).display !== "none" : false;
  })(),
  scrollWidth: document.documentElement.scrollWidth,
  innerWidth: window.innerWidth,
  h1: document.querySelectorAll("h1").length,
}));
check("desktop shows sidebar", desktopMetrics.sidebar, JSON.stringify(desktopMetrics));
check("desktop hides bottom tabbar", desktopMetrics.tabbar === false, JSON.stringify(desktopMetrics));
check("desktop no horizontal overflow", desktopMetrics.scrollWidth <= desktopMetrics.innerWidth + 1, `${desktopMetrics.scrollWidth}/${desktopMetrics.innerWidth}`);
await desktop.screenshot({ path: `${OUT}/hari-ini-desktop.png` });

// --- errors ---
check("no console errors (mobile pages)", consoleErrors.length === 0, consoleErrors.slice(0, 5).join(" | "));
check("no page exceptions", pageErrors.length === 0, pageErrors.slice(0, 5).join(" | "));
check("no failed requests", failedRequests.length === 0, failedRequests.slice(0, 5).join(" | "));
check("no console errors (desktop)", desktopErrors.length === 0, desktopErrors.slice(0, 5).join(" | "));

const sw = await page.evaluate(async () => {
  if (!("serviceWorker" in navigator)) return { supported: false, registered: false };
  const regs = await navigator.serviceWorker.getRegistrations();
  return { supported: true, registered: regs.length > 0, count: regs.length };
});
check("service worker registered", sw.registered, JSON.stringify(sw));

await writeFile(`${OUT}/lead-browser-smoke.json`, JSON.stringify({ results, consoleErrors, pageErrors, failedRequests, dark, dash }, null, 2));

const failed = results.filter((r) => !r.ok);
console.log(`\n=== ${results.length - failed.length}/${results.length} browser checks passed ===`);
for (const f of failed) console.log(`FAILED: ${f.name} — ${f.detail}`);
await browser.close();
process.exit(failed.length > 0 ? 1 : 0);
