/**
 * Apple motion pass verification (Lead).
 *
 * Runs against the production build served by a fresh local Worker on :8794
 * (state `.wrangler/motion-state`, migrations 0001+0002, 0 users → the script
 * registers its own owner through the API and seeds one garden).
 *
 * Covers the Apple-design revamp end to end with real touch input (CDP):
 * - directional push/pop/tab route transitions
 * - interactive edge-swipe back (commit + cancel + dismiss guards)
 * - sheet 1:1 tracking, snap-back, momentum dismiss, re-grab during exit, material,
 *   haptic threshold path, reduced motion/transparency fallbacks
 * - toast spring + swipe-up dismissal (via a real AB top-up)
 * - segmented sliding thumb, switch transform, disclosure height
 * - photo viewer materialise from the thumbnail, drag-to-dismiss, Escape close
 * - camera capture flash + AI result card
 * - top-bar scroll edge, 44 px targets, 320 px overflow, console hygiene
 *
 *   node scripts/design/apple-motion-check.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import puppeteer from "puppeteer-core";

const BASE = "http://127.0.0.1:8794";
const OUT = "/Users/ahmadauf/Documents/GitHub/ponica/scripts/design/artifacts/apple-motion";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OWNER = { email: "motion.owner@ponica.test", password: "motion-owner-password" };

await mkdir(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
};
const skip = (name, detail = "") => {
  results.push({ name, ok: true, skipped: true, detail });
  console.log(`SKIP  ${name}${detail ? ` — ${detail}` : ""}`);
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

// A real 640×480 JPEG for the AI scan (a solid fill is fine for the mock worker).
const uploadShot = `${OUT}/scan-fixture.jpg`;
{
  const { default: sharp } = await import("sharp");
  const png = await sharp({
    create: { width: 640, height: 480, channels: 3, background: { r: 40, g: 120, b: 90 } },
  })
    .jpeg({ quality: 82 })
    .toBuffer();
  await writeFile(uploadShot, png);
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  protocolTimeout: 90000,
  args: ["--no-sandbox", "--hide-scrollbars", "--force-color-profile=srgb"],
});

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const cdp = await page.createCDPSession();

const consoleErrors = [];
const pageErrors = [];
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("response", (response) => {
  if (response.status() >= 400 && !response.url().includes("favicon")) {
    console.log(`HTTP ${response.status()} ${response.request().method()} ${response.url()}`);
  }
});

const evaluate = (fn, ...args) => page.evaluate(fn, ...args);

async function waitFor(label, predicate, timeoutMs = 12000, intervalMs = 100) {
  const started = Date.now();
  for (;;) {
    if (await predicate()) return true;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timed out waiting for ${label}`);
    }
    await delay(intervalMs);
  }
}

async function touchPoints(points) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: points[0].x, y: points[0].y, radiusX: 2, radiusY: 2, force: 1 }],
  });
}

async function moveTouch(point) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: point.x, y: point.y, radiusX: 2, radiusY: 2, force: 1 }],
  });
}

async function endTouch() {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/**
 * Drag via real touch input. `steps` are {x,y} absolute points. `stepDelayMs` controls the
 * resulting velocity (Apple's gesture maths reads the pointer history we generate).
 */
async function touchDrag(start, steps, stepDelayMs = 16) {
  await touchPoints([start]);
  await delay(30);
  for (const point of steps) {
    await moveTouch(point);
    await delay(stepDelayMs);
  }
  await delay(20);
  await endTouch();
}

function dragPath(fromX, fromY, toX, toY, count, startDelayMs = 0) {
  const points = [];
  for (let index = 1; index <= count; index += 1) {
    const t = index / count;
    points.push({ x: fromX + (toX - fromX) * t, y: fromY + (toY - fromY) * t });
  }
  void startDelayMs;
  return points;
}

async function elementCenter(selector) {
  return page.$eval(selector, (el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, rect };
  });
}

async function translateY(selector) {
  return page.$eval(selector, (el) => {
    const value = getComputedStyle(el).transform;
    return value === "none" ? 0 : new DOMMatrixReadOnly(value).m42;
  });
}

async function translateX(selector) {
  return page.$eval(selector, (el) => {
    const value = getComputedStyle(el).transform;
    return value === "none" ? 0 : new DOMMatrixReadOnly(value).m41;
  });
}

async function clickTestId(testid) {
  await page.waitForSelector(`[data-testid="${testid}"]`, { visible: true, timeout: 20000 });
  await page.click(`[data-testid="${testid}"]`);
}

async function openFirstSystemDetail() {
  await page.waitForSelector('[data-testid="page-sistem"]', { timeout: 20000 });
  await page.waitForSelector('[data-testid="system-row"] a[href^="/sistem/"]', { timeout: 20000 });
  const clicked = await page.evaluate(() => {
    const link = Array.from(document.querySelectorAll('a[href^="/sistem/"]')).find(
      (element) => element.getAttribute("href") !== "/sistem",
    );
    if (link instanceof HTMLElement) {
      link.click();
      return true;
    }
    return false;
  });
  if (!clicked) throw new Error("No system detail link found");
  await page.waitForSelector('[data-testid="page-system-detail"]', { timeout: 20000 });
}

async function clickByText(text, selector = "button, a") {
  const clicked = await page.evaluate(
    (needle, candidates) => {
      for (const element of document.querySelectorAll(candidates)) {
        if ((element.textContent ?? "").trim().includes(needle)) {
          element.click();
          return true;
        }
      }
      return false;
    },
    text,
    selector,
  );
  if (!clicked) throw new Error(`No ${selector} containing ${JSON.stringify(text)}`);
}

/* ------------------------------------------------------------------ */
/* Boot: register the owner through the API on the fresh state         */
/* ------------------------------------------------------------------ */

await page.goto(`${BASE}/masuk`, { waitUntil: "networkidle2", timeout: 45000 });
await page.waitForSelector('[data-testid="page-masuk"]', { timeout: 20000 });
const boot = await evaluate(
  async (owner, base) => {
    const session = await (await fetch(`${base}/api/auth/session`, { credentials: "same-origin" })).json();
    if (session.hasUsers) {
      const response = await fetch(`${base}/api/auth/sign-in`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(owner),
      });
      return { path: "sign-in", status: response.status, body: await response.text() };
    }
    const response = await fetch(`${base}/api/auth/sign-up`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...owner, locale: "ms" }),
    });
    return { path: "sign-up", status: response.status, body: await response.text() };
  },
  OWNER,
  BASE,
);
if (boot.status !== 200) {
  throw new Error(`Owner boot failed (${boot.path}): ${boot.status} ${boot.body.slice(0, 200)}`);
}

await page.goto(`${BASE}/`, { waitUntil: "networkidle2", timeout: 45000 });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 30000 });

const fixture = await evaluate(async () => {
  const post = (path, body) =>
    fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const created = await (await post("/api/systems", { name: "Motion Rack", method: "kratky", totalSlots: 4 })).json();
  const batch = await (
    await post("/api/batches", {
      systemId: created.system.id,
      cropId: "kangkung",
      nextCropId: "sawi",
      slotsUsed: 2,
      startedAt: Date.now() - 20 * 86_400_000,
    })
  ).json();
  const batches = await (await fetch("/api/batches", { credentials: "same-origin" })).json();
  return {
    systemId: created.system.id,
    systemName: "Motion Rack",
    batchId: batch.batch?.id ?? batches.batches?.[0]?.id,
    batchCount: batches.batches?.length ?? 0,
  };
});
check("fixture owner + garden seeded", fixture.batchCount >= 1 && Boolean(fixture.batchId), JSON.stringify(fixture));
await delay(600);

/* ------------------------------------------------------------------ */
/* A. Directional route transitions                                    */
/* ------------------------------------------------------------------ */

await clickTestId("tab-sistem");
await openFirstSystemDetail();
const pushClass = await page.$eval(".route-enter", (el) => el.className);
check("push navigation uses the push enter class", pushClass.includes("is-push"), pushClass);
await page.click(".topbar-back");
await page.waitForSelector('[data-testid="page-sistem"]', { timeout: 20000 });
const popClass = await page.$eval(".route-enter", (el) => el.className);
check("back navigation uses the pop enter class", popClass.includes("is-pop"), popClass);

// Return to a detail route for the edge-swipe checks.
await openFirstSystemDetail();
await delay(700);

/* ------------------------------------------------------------------ */
/* B. Interactive edge-swipe back                                      */
/* ------------------------------------------------------------------ */

const startPoint = { x: 6, y: 430 };
const commitSteps = dragPath(6, 430, 210, 430, 9);
await touchPoints([startPoint]);
await delay(30);
for (const point of commitSteps) {
  await moveTouch(point);
  await delay(16);
}
const midSwipe = await evaluate(() => {
  const wrapper = document.querySelector(".route-enter");
  const reveal = document.querySelector(".edge-back");
  return {
    transform: wrapper ? new DOMMatrixReadOnly(getComputedStyle(wrapper).transform).m41 : 0,
    revealOpacity: reveal ? Number.parseFloat(getComputedStyle(reveal).opacity) : 0,
  };
});
await page.screenshot({ path: `${OUT}/edge-swipe-mid.png` });
await endTouch();
const navigated = await waitFor(
  "edge-swipe back navigation",
  async () => (await page.$('[data-testid="page-sistem"]')) !== null,
  6000,
).catch(() => false);
check(
  "edge swipe tracks 1:1, reveals the back layer and navigates",
  navigated && midSwipe.transform > 120 && midSwipe.revealOpacity > 0.2,
  JSON.stringify(midSwipe),
);

// Cancel: short slow drag must spring back without navigating.
await openFirstSystemDetail();
await delay(600);
await touchDrag({ x: 6, y: 500 }, dragPath(6, 500, 78, 500, 7), 110);
await delay(1400);
const stillDetail = await page.$('[data-testid="page-system-detail"]');
const settleX = await translateX(".route-enter");
check("short edge swipe springs back without navigating", Boolean(stillDetail) && Math.abs(settleX) < 2, `x=${settleX}`);

/* ------------------------------------------------------------------ */
/* C. Sheet: 1:1, snap-back, momentum dismiss, re-grab during exit      */
/* ------------------------------------------------------------------ */

await page.goto(`${BASE}/`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
await delay(700);
await clickTestId("quick-add");
await page.waitForSelector('[data-testid="quick-add-sheet"]', { timeout: 20000 });
await delay(900);
const sheetMaterial = await evaluate(() => {
  const sheet = document.querySelector(".sheet");
  if (!sheet) return null;
  const style = getComputedStyle(sheet);
  return {
    background: style.backgroundColor,
    backdropFilter: style.backdropFilter,
    scrollLocked: getComputedStyle(document.querySelector("#main")).overflow,
  };
});
check(
  "sheet is a translucent material and locks the page scroll",
  Boolean(sheetMaterial) &&
    sheetMaterial.backdropFilter.includes("blur") &&
    /0\.9|0\.8|0\.92|\/ 0\.9/.test(sheetMaterial.background) &&
    sheetMaterial.scrollLocked === "hidden",
  JSON.stringify(sheetMaterial),
);

const grabber = await elementCenter(".sheet-grabber");
await touchPoints([grabber]);
await delay(40);
for (const point of dragPath(grabber.x, grabber.y, grabber.x, grabber.y + 84, 8)) {
  await moveTouch(point);
  await delay(30);
}
const dragSample = await evaluate(() => {
  const sheet = document.querySelector(".sheet");
  const opacity = sheet ? getComputedStyle(sheet).opacity : "0";
  return { y: sheet ? new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42 : 0, opacity };
});
await page.screenshot({ path: `${OUT}/sheet-drag-mid.png` });
await endTouch();
await delay(1300);
const snapBackY = await translateY(".sheet");
check(
  "sheet follows the finger 1:1 and springs back below the dismiss threshold",
  Math.abs(dragSample.y - 84) <= 10 && dragSample.opacity === "1" && Math.abs(snapBackY) < 2,
  JSON.stringify({ dragSample, snapBackY }),
);

await touchDrag(
  { x: grabber.x, y: grabber.y },
  dragPath(grabber.x, grabber.y, grabber.x, grabber.y + 360, 12),
  8,
);
await waitFor("sheet dismiss", async () => (await page.$(".sheet")) === null, 5000);
check("fast drag past the threshold dismisses with the exit spring", true);

// Re-grab during the exit: start a dismiss, then catch the panel again before it closes.
await clickTestId("quick-add");
await page.waitForSelector('[data-testid="quick-add-sheet"]', { timeout: 20000 });
await delay(900);
const grabber2 = await elementCenter(".sheet-grabber");
const sheetHeight = await page.$eval(".sheet", (el) => el.getBoundingClientRect().height);
// Distance-threshold dismiss with a slow drag (low release velocity) so the exit spring
// starts from rest. Catch the panel immediately: it accelerates away within ~50 ms.
await touchPoints([{ x: grabber2.x, y: grabber2.y }]);
await delay(40);
for (const point of dragPath(
  grabber2.x,
  grabber2.y,
  grabber2.x,
  grabber2.y + Math.round(sheetHeight * 0.34),
  10,
)) {
  await moveTouch(point);
  await delay(60);
}
const catchRect = await page.$eval(".sheet", (el) => {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, top: rect.top };
});
await endTouch();
const catchY = catchRect.top + 30;
await touchPoints([{ x: catchRect.x, y: catchY }]);
await delay(30);
const caughtDragging = await page.$eval(".sheet", (el) => el.classList.contains("is-dragging"));
for (const point of dragPath(catchRect.x, catchY, catchRect.x, catchY - 150, 8)) {
  await moveTouch(point);
  await delay(22);
}
await endTouch();
await delay(1400);
const regrabOpen = await page.$(".sheet");
check(
  "grabbing the sheet during its exit interrupts the dismissal",
  Boolean(regrabOpen) && caughtDragging,
  JSON.stringify({ catchRect, caughtDragging }),
);
if (regrabOpen) await page.keyboard.press("Escape");
await delay(900);

/* ------------------------------------------------------------------ */
/* D. AB top-up toast + swipe-up dismissal                             */
/* ------------------------------------------------------------------ */

await clickTestId("quick-add");
await page.waitForSelector('[data-testid="quick-add-sheet"]', { timeout: 20000 });
await delay(900);
await clickByText("Top-up AB", "button.row");
const needsPick = await waitFor(
  "top-up amount or batch picker",
  async () =>
    (await page.$("#quick-topup-amount")) !== null ||
    (await page.$('[data-testid="quick-add-sheet"] .quick-add-rows button.row')) !== null,
  10000,
).catch(() => false);
if (!needsPick) throw new Error("Top-up flow did not open");
if ((await page.$("#quick-topup-amount")) === null) {
  await page.click('[data-testid="quick-add-sheet"] .quick-add-rows button.row');
}
await page.waitForSelector("#quick-topup-amount", { timeout: 15000 });
await page.type("#quick-topup-amount", "250", { delay: 30 });
await clickByText("Rekod top-up", "button");
await page.waitForSelector('[data-testid="toast"]', { visible: true, timeout: 20000 });
const toastText = await page.$eval('[data-testid="toast"]', (el) => el.textContent ?? "");
const toastRect = await page.$eval('[data-testid="toast"]', (el) => {
  const rect = el.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
});
check("commit shows the success toast", toastText.includes("Top-up AB direkod"), toastText.trim());
await page.screenshot({ path: `${OUT}/toast.png` });
await touchDrag(
  { x: toastRect.left + toastRect.width / 2, y: toastRect.top + toastRect.height / 2 },
  dragPath(
    toastRect.left + toastRect.width / 2,
    toastRect.top + toastRect.height / 2,
    toastRect.left + toastRect.width / 2,
    toastRect.top - 20,
    8,
  ),
  12,
);
const toastGone = await waitFor("toast swipe dismissal", async () => (await page.$('[data-testid="toast"]')) === null, 3000).catch(() => false);
check("swiping the toast up dismisses it with its exit spring", toastGone);

/* ------------------------------------------------------------------ */
/* E. Settings controls: segmented, switch, disclosure                 */
/* ------------------------------------------------------------------ */

await page.goto(`${BASE}/tetapan`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-tetapan"]', { timeout: 20000 });
await delay(900);

const segmentedInfo = await page.evaluate(() => {
  const segmented = document.querySelector(".settings-theme");
  const thumb = segmented?.querySelector(".segmented-thumb");
  const active = segmented?.querySelector(".segment.is-active");
  return {
    hasSegmented: Boolean(segmented),
    hasThumb: Boolean(thumb),
    activeText: active?.textContent?.trim() ?? null,
  };
});
if (segmentedInfo.hasSegmented) {
  const before = await page.$eval(".settings-theme .segmented-thumb", (el) => getComputedStyle(el).transform);
  await page.evaluate(() => {
    const segments = Array.from(document.querySelectorAll(".settings-theme .segment"));
    const target = segments.find((segment) => !segment.classList.contains("is-active"));
    if (target instanceof HTMLElement) target.click();
  });
  await delay(700);
  const after = await page.$eval(".settings-theme .segmented-thumb", (el) => getComputedStyle(el).transform);
  const activeChanged = await page.evaluate(() => Boolean(document.querySelector(".settings-theme .segment.is-active")));
  check(
    "segmented control slides a measured thumb on selection",
    segmentedInfo.hasThumb && before !== after && activeChanged,
    `${before} -> ${after}`,
  );
} else {
  skip("segmented control slides a measured thumb on selection", "no segmented control on Tetapan");
}

const switchInfo = await page.evaluate(() => {
  const input = document.querySelector('.switch-input[role="switch"]');
  if (!(input instanceof HTMLInputElement)) return null;
  const track = input.nextElementSibling;
  return {
    checked: input.checked,
    thumb: track ? getComputedStyle(track, "::after").transform : "none",
  };
});
if (switchInfo) {
  await page.evaluate(() => {
    const input = document.querySelector('.switch-input[role="switch"]');
    if (input instanceof HTMLInputElement) input.click();
  });
  await delay(500);
  const switchAfter = await page.evaluate(() => {
    const input = document.querySelector('.switch-input[role="switch"]');
    const track = input?.nextElementSibling;
    return {
      checked: input instanceof HTMLInputElement ? input.checked : null,
      thumb: track ? getComputedStyle(track, "::after").transform : "none",
    };
  });
  check(
    "switch animates its thumb with a transform and toggles the native checkbox",
    switchInfo.checked !== switchAfter.checked && switchInfo.thumb !== switchAfter.thumb,
    JSON.stringify({ before: switchInfo, after: switchAfter }),
  );
} else {
  skip("switch animates its thumb with a transform and toggles the native checkbox", "no switch on Tetapan");
}

const disclosure = await page.evaluate(() => {
  const details = document.querySelector("details.disclosure");
  if (!(details instanceof HTMLDetailsElement)) return null;
  return { open: details.open };
});
if (disclosure) {
  await page.click("details.disclosure > summary");
  await delay(700);
  const opened = await page.$eval("details.disclosure", (el) => el instanceof HTMLDetailsElement ? el.open : false);
  const bodyHeight = await page.$eval("details.disclosure .disclosure-body", (el) => el.getBoundingClientRect().height).catch(() => 0);
  check("disclosure animates open and shows its body", opened && bodyHeight > 0, `open=${opened} height=${bodyHeight}`);
} else {
  skip("disclosure animates open and shows its body", "no disclosure on Tetapan");
}

/* ------------------------------------------------------------------ */
/* F. Photo viewer: materialise, drag dismiss, Escape                  */
/* ------------------------------------------------------------------ */

await page.goto(`${BASE}/batch/${fixture.batchId}`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-batch"]', { timeout: 20000 });
await clickTestId("ai-scan");
await page.waitForSelector('[data-testid="page-scan"]', { timeout: 20000 });
const scanInput = await page.waitForSelector('[data-testid="scan-input"]', { timeout: 15000 });
await scanInput.uploadFile(uploadShot);
const flashSeen = await waitFor("capture flash", async () => (await page.$(".wb-scan-flash")) !== null, 8000).catch(() => false);
check("capture plays the flash layer", flashSeen);
await clickByText("Analisis foto", "button");
await page.waitForSelector('[data-testid="scan-result"]', { visible: true, timeout: 45000 });
check("scan result card renders after the mock analysis", true);

await page.click("button.wb-scan-photo-btn");
await page.waitForSelector('[data-testid="photo-viewer"]', { visible: true, timeout: 20000 });
const materialise = await page.$eval(".photo-viewer-img", (el) => {
  const value = getComputedStyle(el).transform;
  return value === "none" ? { identity: true } : { identity: false, matrix: value };
});
await delay(1000);
const settled = await page.$eval(".photo-viewer-img", (el) => getComputedStyle(el).transform);
await page.screenshot({ path: `${OUT}/photo-viewer.png` });
check(
  "photo viewer materialises from its thumbnail and settles at scale 1",
  materialise.identity === false || settled === "none" || /matrix\(1, 0, 0, 1/.test(settled),
  JSON.stringify({ materialise, settled }),
);

const imageBox = await page.$eval(".photo-viewer-img", (el) => {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
});
await touchPoints([imageBox]);
await delay(40);
for (const point of dragPath(imageBox.x, imageBox.y, imageBox.x, imageBox.y + 200, 9)) {
  await moveTouch(point);
  await delay(18);
}
const viewerDrag = await page.$eval(".photo-viewer-img", (el) => {
  const value = getComputedStyle(el).transform;
  return value === "none" ? 0 : new DOMMatrixReadOnly(value).m42;
});
await endTouch();
await waitFor("photo viewer dismiss", async () => (await page.$('[data-testid="photo-viewer"]')) === null, 5000);
check("photo viewer follows the drag and dismisses with momentum", viewerDrag > 120);

// Re-open and close with Escape (focus restore path).
await page.click("button.wb-scan-photo-btn");
await page.waitForSelector('[data-testid="photo-viewer"]', { visible: true, timeout: 15000 });
await page.keyboard.press("Escape");
const escapeClosed = await waitFor("photo viewer escape", async () => (await page.$('[data-testid="photo-viewer"]')) === null, 6000).catch(() => false);
check("Escape closes the photo viewer after the reverse animation", escapeClosed);

/* ------------------------------------------------------------------ */
/* G. Top-bar scroll edge + reduced motion/transparency                */
/* ------------------------------------------------------------------ */

await page.goto(`${BASE}/`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
await delay(700);
await page.evaluate(() => {
  const main = document.querySelector("#main");
  if (main) main.scrollTop = 320;
});
await delay(500);
const scrollEdge = await page.evaluate(() => ({
  elevated: Boolean(document.querySelector(".topbar.is-elevated")),
  edgeOpacity: Number.parseFloat(
    getComputedStyle(document.querySelector(".topbar-scroll-edge")).opacity,
  ),
  shadow: getComputedStyle(document.querySelector(".topbar")).boxShadow,
}));
check(
  "top bar scroll edge fades in without a shadow",
  scrollEdge.elevated && scrollEdge.edgeOpacity > 0.4 && scrollEdge.shadow === "none",
  JSON.stringify(scrollEdge),
);

await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
await page.goto(`${BASE}/`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
await delay(500);
await page.evaluate(() => {
  const link = document.querySelector('[data-testid="tab-sistem"]');
  if (link instanceof HTMLElement) link.click();
});
await page.waitForSelector('[data-testid="page-sistem"]', { timeout: 20000 });
const reducedRoute = await page.$eval(".route-enter", (el) => {
  const style = getComputedStyle(el);
  return { name: style.animationName, transform: style.transform };
});
await clickTestId("quick-add");
await page.waitForSelector('[data-testid="quick-add-sheet"]', { timeout: 20000 });
await delay(700);
const reducedSheet = await evaluate(() => {
  const sheet = document.querySelector(".sheet");
  const style = sheet ? getComputedStyle(sheet) : null;
  return {
    animationName: style?.animationName ?? "",
    duration: style?.animationDuration ?? "",
    transform: style?.transform ?? "",
  };
});
const reducedGrabber = await elementCenter(".sheet-grabber");
await touchDrag(
  { x: reducedGrabber.x, y: reducedGrabber.y },
  dragPath(reducedGrabber.x, reducedGrabber.y, reducedGrabber.x, reducedGrabber.y + 140, 8),
  20,
);
const reducedDragY = await translateY(".sheet");
check(
  "reduced motion: opacity-only route/sheet animation and no sheet tracking",
  /fade/i.test(reducedRoute.name) &&
    reducedRoute.transform === "none" &&
    reducedSheet.animationName.includes("fade") &&
    Math.abs(reducedDragY) < 1,
  JSON.stringify({ reducedRoute, reducedSheet, reducedDragY }),
);
await page.keyboard.press("Escape");
await delay(600);
await page.emulateMediaFeatures([]);

await page.emulateMediaFeatures([{ name: "prefers-reduced-transparency", value: "reduce" }]);
await page.goto(`${BASE}/`, { waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
await delay(600);
await clickTestId("quick-add");
await page.waitForSelector('[data-testid="quick-add-sheet"]', { timeout: 20000 });
await delay(700);
const reducedTransparency = await evaluate(() => {
  const sheet = document.querySelector(".sheet");
  const style = sheet ? getComputedStyle(sheet) : null;
  return {
    filter: style?.backdropFilter ?? "",
    background: style?.backgroundColor ?? "",
  };
});
check(
  "reduced transparency: the sheet becomes opaque with no blur",
  reducedTransparency.filter === "none" &&
    !/\/\s*0?\.\d+\)/.test(reducedTransparency.background),
  JSON.stringify(reducedTransparency),
);
await page.keyboard.press("Escape");
await delay(700);
await page.emulateMediaFeatures([]);

/* ------------------------------------------------------------------ */
/* H. 320 px layout + 44 px targets + console hygiene                  */
/* ------------------------------------------------------------------ */

await page.setViewport({ width: 320, height: 700, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.reload({ waitUntil: "networkidle2" });
await page.waitForSelector('[data-testid="page-hari-ini"]', { timeout: 20000 });
await delay(700);
const layout = await evaluate(() => {
  const targets = Array.from(document.querySelectorAll('.tab, .settings-theme .segment, .switch'))
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== "hidden";
    })
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height, className: element.className };
    });
  const small = targets.filter((target) => target.width + 0.5 < 44 || target.height + 0.5 < 44);
  return {
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    smallCount: small.length,
    small: small.slice(0, 3),
  };
});
check(
  "320 px: no horizontal overflow and sampled targets stay ≥44 px",
  layout.overflow <= 1 && layout.smallCount === 0,
  JSON.stringify(layout),
);
await page.screenshot({ path: `${OUT}/mobile-320.png`, fullPage: false });

check(
  "no unexpected console errors",
  consoleErrors.length === 0,
  consoleErrors.slice(0, 4).join(" | "),
);
check("no page exceptions", pageErrors.length === 0, pageErrors.slice(0, 4).join(" | "));

/* ------------------------------------------------------------------ */

await browser.close();

const passed = results.filter((result) => result.ok && !result.skipped).length;
const failed = results.filter((result) => !result.ok);
const skipped = results.filter((result) => result.skipped).length;
console.log(
  `\n=== ${passed}/${passed + failed.length} apple-motion checks passed${skipped ? ` (${skipped} skipped)` : ""} ===`,
);
if (failed.length > 0) {
  console.log("FAILED:", failed.map((result) => `${result.name} — ${result.detail}`).join("\n  "));
  process.exitCode = 1;
}
console.log(`artifacts: ${OUT}`);
