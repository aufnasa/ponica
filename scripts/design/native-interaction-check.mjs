/**
 * Native interaction regression check (Lead) — runs against the already-running Vite dev
 * server at http://localhost:5173 with the seeded dev owner (lead-dev@ponica.local).
 *
 *   node scripts/design/native-interaction-check.mjs
 */
import { mkdir } from "node:fs/promises";
import puppeteer from "puppeteer-core";

const BASE = "http://localhost:5173";
const OUT = "/Users/ahmadauf/Documents/GitHub/ponica/scripts/design/artifacts/native";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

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
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--force-color-profile=srgb"],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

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

async function evaluateRetry(fn, attempts = 8) {
  for (let i = 1; i <= attempts; i += 1) {
    try {
      return await page.evaluate(fn);
    } catch (error) {
      if (i === attempts) throw error;
      await delay(300);
    }
  }
  return undefined;
}

/* ---------------- boot + login ---------------- */
await page.goto(`${BASE}/`, { waitUntil: "networkidle2", timeout: 45000 });
const landing = await page.waitForSelector('[data-testid="page-masuk"], [data-testid="page-hari-ini"]', { timeout: 20000 });
const landingId = await landing.evaluate((el) => el.getAttribute("data-testid"));
if (landingId === "page-masuk") {
  // The dev instance rate-limits repeated sign-ins (10/5 min) — that is real behaviour.
  // Wait out a 429 once instead of mis-reporting the app as broken.
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    await page.type('[data-testid="auth-email"]', "lead-dev@ponica.local");
    await page.type('[data-testid="auth-password"]', "lead-dev-password");
    await page.click('[data-testid="auth-submit"]');
    try {
      await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 12000 });
      break;
    } catch (error) {
      const retryHint = await page.evaluate(() => document.body.innerText.match(/(\d+)\s*(saat|seconds?)/i)?.[1] ?? null);
      if (attempt === 2) throw error;
      await delay(Number(retryHint ?? 20) * 1000 + 2000);
      await page.evaluate(() => {
        const email = document.querySelector('[data-testid="auth-email"]');
        if (email instanceof HTMLInputElement) email.value = "";
      });
      await page.click('[data-testid="auth-email"]', { clickCount: 3 });
      await page.keyboard.press("Backspace");
      await page.click('[data-testid="auth-password"]', { clickCount: 3 });
      await page.keyboard.press("Backspace");
    }
  }
} else {
  await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 30000 });
}
await page.waitForNetworkIdle({ timeout: 12000 }).catch(() => {});
await delay(900);
check("app boots signed-in on the dashboard", true);

const supportsRouteEnter = await evaluateRetry(() => {
  const el = document.querySelector(".route-enter");
  return Boolean(el) && !["none", ""].includes(getComputedStyle(el).animationName);
});
check("route content mounts with an enter transition", supportsRouteEnter, "no .route-enter animation");

/* ---------------- top bar scroll edge effect ---------------- */
const topbarInitial = await evaluateRetry(() => ({
  elevated: document.querySelector('[data-testid="topbar"]')?.classList.contains("is-elevated") ?? null,
  shadow: getComputedStyle(document.querySelector('[data-testid="topbar"]')).boxShadow,
}));
check("top bar is flat at scroll top", topbarInitial.elevated === false, JSON.stringify(topbarInitial));

await page.evaluate(() => {
  const wrap = document.querySelector(".page-wrap");
  wrap.scrollTo(0, 420);
});
await delay(350);
const topbarScrolled = await evaluateRetry(() => {
  const bar = document.querySelector('[data-testid="topbar"]');
  return { elevated: bar.classList.contains("is-elevated"), scrollTop: Math.round(document.querySelector(".page-wrap").scrollTop) };
});
check("top bar gains elevation after scrolling", topbarScrolled.elevated === true, JSON.stringify(topbarScrolled));
await page.screenshot({ path: `${OUT}/topbar-elevated.png` });

/* ---------------- re-tap active tab scrolls to top ---------------- */
const beforeRetap = await page.evaluate(() => Math.round(document.querySelector(".page-wrap").scrollTop));
await page.click('[data-testid="tab-hari-ini"]');
await delay(900);
const afterRetap = await page.evaluate(() => Math.round(document.querySelector(".page-wrap").scrollTop));
check("re-tapping the active tab scrolls to the top", beforeRetap > 200 && afterRetap <= 2, `${beforeRetap} -> ${afterRetap}`);

/* ---------------- navigation resets scroll ---------------- */
await page.evaluate(() => {
  document.querySelector(".page-wrap").scrollTo(0, 300);
});
await delay(200);
const batchHref = await page.evaluate(() => document.querySelector('a[href^="/batch/"]')?.getAttribute("href") ?? null);
if (batchHref) {
  await page.click(`a[href="${batchHref}"]`);
  await page.waitForSelector('[data-testid="page-batch"]', { timeout: 20000 });
  await page.waitForNetworkIdle({ timeout: 10000 }).catch(() => {});
  await delay(600);
  const navState = await evaluateRetry(() => ({
    scrollTop: Math.round(document.querySelector(".page-wrap").scrollTop),
    routeEnter: Boolean(document.querySelector(".route-enter")),
  }));
  check("new screen opens at the top", navState.scrollTop === 0, JSON.stringify(navState));
  check("route-enter wrapper is present on the new screen", navState.routeEnter, JSON.stringify(navState));
} else {
  check("batch link found on dashboard", false, "no /batch/ link");
}

/* ---------------- in-app photo lightbox ---------------- */
await page.waitForSelector(".wb-log-photo", { timeout: 20000 }).catch(() => {});
const hasPhoto = await page.$(".wb-log-photo");
if (hasPhoto) {
  await page.click(".wb-log-photo");
  await page.waitForSelector('[data-testid="photo-viewer"]', { timeout: 8000 });
  await delay(250);
  const lightbox = await evaluateRetry(() => {
    const viewer = document.querySelector('[data-testid="photo-viewer"]');
    const img = viewer?.querySelector("img");
    return {
      role: viewer?.getAttribute("role"),
      modal: viewer?.getAttribute("aria-modal"),
      imgSrc: img?.getAttribute("src") ?? "",
      bodyOverflow: document.body.style.overflow,
      focused: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName,
    };
  });
  check("photo opens in an in-app dialog", lightbox.role === "dialog" && lightbox.modal === "true", JSON.stringify(lightbox));
  check("lightbox shows the private photo URL", lightbox.imgSrc.includes("/api/photos/"), lightbox.imgSrc);
  check("background scroll locked behind the lightbox", lightbox.bodyOverflow === "hidden", JSON.stringify(lightbox));
  await page.screenshot({ path: `${OUT}/photo-lightbox.png` });
  await page.keyboard.press("Escape");
  await delay(250);
  const closed = await evaluateRetry(() => ({
    open: Boolean(document.querySelector('[data-testid="photo-viewer"]')),
    restored: document.activeElement?.classList.contains("wb-log-photo") ?? false,
    bodyOverflow: document.body.style.overflow,
  }));
  check("Escape closes the lightbox", closed.open === false, JSON.stringify(closed));
  check("focus returns to the photo thumbnail", closed.restored === true, JSON.stringify(closed));
  check("background scroll restored", closed.bodyOverflow === "", JSON.stringify(closed));
} else {
  check("AI photo log present for the lightbox test", false, "no .wb-log-photo (needs the seeded mock scan)");
}

/* ---------------- bottom sheet drag + dismissal ---------------- */
await page.click('[data-testid="quick-add"]');
await page.waitForSelector(".sheet-backdrop .sheet", { timeout: 8000 });
await delay(500);
const sheetInfo = await evaluateRetry(() => {
  const panel = document.querySelector(".sheet-backdrop .sheet");
  const grabber = document.querySelector(".sheet-backdrop .sheet-grabber");
  const wrap = document.querySelector(".page-wrap");
  return {
    panel: panel.getBoundingClientRect().toJSON(),
    grabber: grabber.getBoundingClientRect().toJSON(),
    wrapOverflow: getComputedStyle(wrap).overflowY,
    wrapScrollTop: wrap.scrollTop,
  };
});
check("background scroller is locked while the sheet is open", sheetInfo.wrapOverflow === "hidden", JSON.stringify(sheetInfo));
check("sheet content exists and is measurable", sheetInfo.panel.height > 120, JSON.stringify(sheetInfo.panel));

const drag = async (offsetY, release = true) => {
  const g = sheetInfo.grabber;
  const x = Math.round(g.left + g.width / 2);
  await page.mouse.move(x, Math.round(g.top + g.height / 2));
  await page.mouse.down();
  const steps = 6;
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(x, Math.round(g.top + g.height / 2 + (offsetY * i) / steps));
    await delay(35);
  }
  const during = await evaluateRetry(() => {
    const panel = document.querySelector(".sheet-backdrop .sheet");
    return getComputedStyle(panel).transform;
  });
  if (release) {
    await page.mouse.up();
    await delay(450);
  }
  return during;
};

// 1:1 tracking on the way down, then a sub-threshold release snaps back but stays open.
const duringSmall = await drag(48);
// Regression: the backdrop dim must never fade the panel itself while dragging.
const dragOpacity = await evaluateRetry(() => {
  const panel = document.querySelector(".sheet-backdrop .sheet");
  const scrim = document.querySelector(".sheet-scrim");
  const backdrop = document.querySelector(".sheet-backdrop");
  return {
    panelOpacity: getComputedStyle(panel).opacity,
    backdropOpacity: getComputedStyle(backdrop).opacity,
    scrimOpacity: scrim ? getComputedStyle(scrim).opacity : null,
  };
});
check(
  "sheet panel stays fully opaque during drag",
  dragOpacity.panelOpacity === "1",
  JSON.stringify(dragOpacity),
);
const smallOpen = await evaluateRetry(() => Boolean(document.querySelector(".sheet-backdrop .sheet")));
check("grabber drag tracks the pointer 1:1", /matrix\(1, 0, 0, 1, 0, (3[0-9]|4[0-9]|5[0-9])\)/.test(duringSmall), duringSmall);
check("small drag snaps back and keeps the sheet open", smallOpen === true, String(smallOpen));
let afterSnap = "";
for (let i = 0; i < 12; i += 1) {
  await delay(100);
  afterSnap = await evaluateRetry(() => {
    const panel = document.querySelector(".sheet-backdrop .sheet");
    return panel ? getComputedStyle(panel).transform : "closed";
  });
  if (afterSnap === "none" || /matrix\(1, 0, 0, 1, 0, 0\)/.test(afterSnap)) break;
}
check("snap-back settles to the resting position", afterSnap === "none" || /matrix\(1, 0, 0, 1, 0, 0\)/.test(afterSnap), afterSnap);

// Large downward drag past the threshold dismisses.
await drag(Math.round(sheetInfo.panel.height * 0.55));
const dismissed = await evaluateRetry(() => Boolean(document.querySelector(".sheet-backdrop")));
check("drag past the dismiss threshold closes the sheet", dismissed === false, String(dismissed));

// Escape + focus restore on a fresh open.
await page.click('[data-testid="quick-add"]');
await page.waitForSelector(".sheet-backdrop .sheet", { timeout: 8000 });
await delay(400);
await page.keyboard.press("Escape");
await delay(350);
const escClosed = await evaluateRetry(() => ({
  open: Boolean(document.querySelector(".sheet-backdrop")),
  focus: document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName,
  bodyOverflow: document.body.style.overflow,
}));
check("Escape closes the sheet and restores focus to the FAB", escClosed.open === false && escClosed.focus === "quick-add", JSON.stringify(escClosed));
check("body scroll restored after the sheet closes", escClosed.bodyOverflow === "", JSON.stringify(escClosed));

/* ---------------- installed-PWA chrome meta ---------------- */
// Return to a known screen first (we may be on the batch detail after the lightbox test).
await page.goto(`${BASE}/`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
await delay(400);
await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
await page.reload({ waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
await delay(300);
const darkMeta = await evaluateRetry(() => ({
  theme: document.documentElement.dataset.theme,
  statusBar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute("content"),
  themeColor: [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute("content")),
}));
check("dark theme flips the iOS standalone status bar", darkMeta.theme === "dark" && darkMeta.statusBar === "black", JSON.stringify(darkMeta));

await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
await page.reload({ waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
await delay(300);
const lightMeta = await evaluateRetry(() => ({
  theme: document.documentElement.dataset.theme,
  statusBar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute("content"),
}));
check("light theme restores the default status bar", lightMeta.theme === "light" && lightMeta.statusBar === "default", JSON.stringify(lightMeta));

/* ---------------- console cleanliness ---------------- */
check("no console errors during the interaction pass", consoleErrors.length === 0, consoleErrors.slice(0, 4).join(" | "));
check("no page exceptions", pageErrors.length === 0, pageErrors.slice(0, 4).join(" | "));
check("no failed requests", failedRequests.length === 0, failedRequests.slice(0, 4).join(" | "));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n=== ${results.length - failed.length}/${results.length} native interaction checks passed ===`);
for (const f of failed) console.log(`FAILED: ${f.name} — ${f.detail}`);
process.exit(failed.length > 0 ? 1 : 0);
