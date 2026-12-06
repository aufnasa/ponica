/**
 * Runtime browser audits (design-system §10/§11/§12).
 *
 * The page-side collection function is one self-contained function so puppeteer can
 * serialise it; all interpretation into PASS/FAIL happens in Node where the evidence
 * is also persisted. Checks are deliberately coupled to the written contract, not to
 * implementation details:
 *   - one h1, no unlabelled icon-only buttons, 44 px effective targets
 *   - no horizontal overflow / escaped elements, no nested vertical scrollers
 *   - mobile-native computed checks (overscroll, tap highlight, 16 px fields, shell dvh,
 *     tab bar placement, safe-area padding presence)
 *   - PWA metadata (viewport, theme-color, manifest, service worker)
 *   - console errors, page exceptions, failed requests
 */

const TAP_MIN = 44;

/** Attach listeners that accumulate console errors / exceptions / failed requests. */
export async function installCapture(page) {
  const state = { consoleErrors: [], pageErrors: [], failedRequests: [], httpErrors: [] };
  const onConsole = (message) => {
    if (message.type() !== "error") return;
    const location = message.location();
    state.consoleErrors.push({
      text: message.text(),
      url: location?.url || null,
      line: location?.lineNumber ?? null,
    });
  };
  const onPageError = (error) => {
    state.pageErrors.push({ message: error.message, stack: (error.stack || "").split("\n").slice(0, 6).join("\n") });
  };
  const onRequestFailed = (request) => {
    const failure = request.failure();
    const errorText = failure?.errorText || "unknown";
    if (errorText.includes("net::ERR_ABORTED")) return; // navigation/asset aborts are expected
    state.failedRequests.push({ url: request.url(), method: request.method(), errorText });
  };
  const onResponse = (response) => {
    const status = response.status();
    if (status < 400) return;
    const url = response.url();
    if (url.includes("favicon") && status === 404) return;
    state.httpErrors.push({ url, status, method: response.request().method() });
  };
  page.on("console", onConsole);
  page.on("pageerror", onPageError);
  page.on("requestfailed", onRequestFailed);
  page.on("response", onResponse);

  return {
    state,
    reset() {
      state.consoleErrors.length = 0;
      state.pageErrors.length = 0;
      state.failedRequests.length = 0;
      state.httpErrors.length = 0;
    },
    detach() {
      page.off("console", onConsole);
      page.off("pageerror", onPageError);
      page.off("requestfailed", onRequestFailed);
      page.off("response", onResponse);
    },
  };
}

/**
 * Wait until the app has stopped showing its loading skeletons. Much faster and more
 * meaningful than `waitForNetworkIdle` (the service worker and background queries keep
 * the network "busy", which cost ~8 s per state before this).
 */
export async function settlePage(page, { timeoutMs = 2_500 } = {}) {
  await Promise.race([
    page.evaluate(async () => {
      if (document.fonts?.ready) await document.fonts.ready;
      return true;
    }).catch(() => null),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
  await page
    .waitForFunction(() => document.querySelectorAll(".skeleton, .skeleton-line").length === 0, {
      timeout: Math.min(timeoutMs, 2_000),
    })
    .catch(() => {});
  // Route transitions translate the page (push +18px / pop −14px, 320ms). Measuring
  // tap targets/overflow mid-animation produces false positives, so wait for the
  // route wrapper's animations to finish (reduced-motion: 160ms opacity fade).
  await page
    .waitForFunction(
      () => {
        const wrappers = [...document.querySelectorAll(".route-enter")];
        return wrappers.every((wrapper) => {
          if (typeof wrapper.getAnimations !== "function") return true;
          return wrapper.getAnimations().every((animation) => animation.playState !== "running");
        });
      },
      { timeout: 900, polling: 50 },
    )
    .catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 80));
}

/** Navigate and wait for the page-specific marker; never throws — returns a status. */
export async function gotoAndSettle(page, url, { waitFor = null, timeoutMs = 20_000 } = {}) {
  const started = Date.now();
  let navigationError = null;
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  } catch (error) {
    navigationError = error.message;
  }
  let readyError = null;
  if (!navigationError) {
    if (waitFor) {
      const selector = Array.isArray(waitFor) ? waitFor.join(",") : waitFor;
      try {
        await page.waitForSelector(selector, { visible: true, timeout: timeoutMs });
      } catch (error) {
        readyError = error.message;
      }
    }
    if (!readyError) await settlePage(page);
  }
  return {
    ok: !navigationError && !readyError,
    url: page.url(),
    elapsedMs: Date.now() - started,
    navigationError,
    readyError,
  };
}

/**
 * Collect the full runtime audit snapshot. One evaluate round-trip; everything is
 * plain JSON so it can be persisted as evidence.
 */
export async function collectPageAudit(page, { viewport, theme }) {
  return page.evaluate(
    ({
      mobile,
      innerWidthExpected,
      tapMin,
    }) => {
      const seen = new Set();
      const describe = (el) => {
        if (!el || el.nodeType !== 1) return "?";
        const parts = [el.tagName.toLowerCase()];
        if (el.id) parts.push(`#${el.id}`);
        const testid = el.getAttribute?.("data-testid");
        if (testid) parts.push(`[data-testid=${testid}]`);
        const classes = [...(el.classList || [])].slice(0, 3);
        if (classes.length) parts.push(`.${classes.join(".")}`);
        return parts.join("");
      };
      const rectOf = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom, left: r.left, top: r.top };
      };
      const styleOf = (el) => getComputedStyle(el);
      const isVisible = (el) => {
        if (!el || el.nodeType !== 1) return false;
        if (el.closest("[hidden]")) return false;
        if (el.closest('[aria-hidden="true"]')) return false;
        const style = styleOf(el);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
        if (Number(style.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const uniqPush = (list, item) => {
        const key = JSON.stringify(item);
        if (seen.has(key)) return;
        seen.add(key);
        list.push(item);
      };

      const root = document.documentElement;
      const body = document.body;

      /* ---------------- headings ---------------- */
      const h1s = [...document.querySelectorAll("h1")].map((el) => ({
        text: (el.textContent || "").trim().slice(0, 80),
        visible: isVisible(el),
        selector: describe(el),
      }));

      /* ---------------- tap targets ---------------- */
      const interactiveSelector = [
        "a[href]",
        "button",
        'input:not([type="hidden"])',
        "select",
        "textarea",
        "summary",
        '[role="button"]',
        '[role="tab"]',
        '[role="link"]',
        '[role="switch"]',
        '[role="checkbox"]',
      ].join(",");
      const tapTargets = { total: 0, offenders: [], inlineLinkOffenders: [] };
      const effectiveRect = (el) => {
        let rect = rectOf(el);
        const tag = el.tagName.toLowerCase();
        if (["input", "select", "textarea"].includes(tag)) {
          const id = el.getAttribute("id");
          const label = (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) || el.closest("label");
          if (label) {
            const lr = rectOf(label);
            const left = Math.min(rect.left, lr.left);
            const top = Math.min(rect.top, lr.top);
            const right = Math.max(rect.right, lr.right);
            const bottom = Math.max(rect.bottom, lr.bottom);
            rect = { ...rect, left, top, right, bottom, width: right - left, height: bottom - top };
          }
        }
        return rect;
      };
      for (const el of document.querySelectorAll(interactiveSelector)) {
        if (!isVisible(el)) continue;
        if (el.classList.contains("skip-link") || el.getAttribute("data-testid") === "skip-link") continue;
        const style = styleOf(el);
        if (el.getAttribute("aria-hidden") === "true") continue;
        tapTargets.total += 1;
        const rect = effectiveRect(el);
        if (rect.width + 0.5 < tapMin || rect.height + 0.5 < tapMin) {
          const parent = el.parentElement;
          const isInlineLink =
            el.tagName.toLowerCase() === "a" && style.display === "inline" && parent && ["p", "li", "span", "div"].includes(parent.tagName.toLowerCase());
          const record = {
            selector: describe(el),
            text: (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 60),
            width: Math.round(rect.width * 10) / 10,
            height: Math.round(rect.height * 10) / 10,
            kind: isInlineLink ? "inline-link" : "control",
            touchAction: style.touchAction,
          };
          if (isInlineLink) uniqPush(tapTargets.inlineLinkOffenders, record);
          else uniqPush(tapTargets.offenders, record);
        }
      }

      /* ---------------- accessible names for icon-only controls ---------------- */
      const accessibleName = (el) => {
        const labelledby = el.getAttribute("aria-labelledby");
        if (labelledby) {
          const text = labelledby
            .split(/\s+/)
            .map((id) => document.getElementById(id))
            .filter(Boolean)
            .map((node) => node.textContent || "")
            .join(" ")
            .trim();
          if (text) return { name: text, source: "aria-labelledby" };
        }
        const aria = el.getAttribute("aria-label");
        if (aria && aria.trim()) return { name: aria.trim(), source: "aria-label" };
        const visibleText = (el.innerText || el.textContent || "").trim();
        if (visibleText) return { name: visibleText, source: "text" };
        const img = el.querySelector("img[alt]");
        if (img && img.alt.trim()) return { name: img.alt.trim(), source: "img-alt" };
        return { name: "", source: null };
      };
      const iconButtons = { total: 0, unlabelled: [], missingAriaLabel: [] };
      for (const el of document.querySelectorAll('button, [role="button"]')) {
        if (!isVisible(el)) continue;
        if (el.getAttribute("aria-hidden") === "true") continue;
        iconButtons.total += 1;
        const visibleText = (el.innerText || "").trim();
        const isIconOnly = !visibleText && Boolean(el.querySelector("svg, img, [class*=icon]"));
        const { name, source } = accessibleName(el);
        if (!name) {
          uniqPush(iconButtons.unlabelled, { selector: describe(el), html: el.outerHTML.slice(0, 220) });
        } else if (isIconOnly && source !== "aria-label" && source !== "aria-labelledby") {
          uniqPush(iconButtons.missingAriaLabel, {
            selector: describe(el),
            name,
            source,
            html: el.outerHTML.slice(0, 220),
          });
        }
      }

      /* ---------------- overflow ---------------- */
      const overflow = {
        innerWidth: window.innerWidth,
        expectedWidth: innerWidthExpected,
        documentScrollWidth: root.scrollWidth,
        bodyScrollWidth: body ? body.scrollWidth : null,
        clientWidth: root.clientWidth,
        escapedElements: [],
      };
      const clipState = (el) => {
        let node = el.parentElement;
        let clipped = false;
        while (node && node !== document.body) {
          const style = styleOf(node);
          const ox = style.overflowX;
          if (ox === "hidden" || ox === "clip" || ox === "auto" || ox === "scroll") {
            const nr = node.getBoundingClientRect();
            const er = el.getBoundingClientRect();
            if (er.left >= nr.left - 1 && er.right <= nr.right + 1) {
              clipped = true;
              break;
            }
          }
          node = node.parentElement;
        }
        return clipped;
      };
      if (body) {
        for (const el of body.querySelectorAll("*")) {
          if (!isVisible(el)) continue;
          const r = el.getBoundingClientRect();
          const beyondRight = r.right > window.innerWidth + 1;
          const beyondLeft = r.left < -1;
          if (!beyondRight && !beyondLeft) continue;
          const style = styleOf(el);
          if (style.position === "fixed") continue;
          if (clipState(el)) continue;
          // Ignore huge page-level containers that simply wrap clipped content.
          if (el === body || el === root) continue;
          uniqPush(overflow.escapedElements, {
            selector: describe(el),
            rect: { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) },
            reason: beyondRight ? "beyond-right" : "beyond-left",
          });
          if (overflow.escapedElements.length >= 15) break;
        }
      }

      /* ---------------- scrollers ---------------- */
      const scrollers = { vertical: [], horizontal: [] };
      for (const el of document.querySelectorAll("body *")) {
        if (!isVisible(el)) continue;
        const style = styleOf(el);
        const oy = style.overflowY;
        const ox = style.overflowX;
        if ((oy === "auto" || oy === "scroll" || oy === "overlay") && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 0) {
          // Contract: the shell's main content region is the app's primary scroller
          // (fixed top bar + tab bar require it); .sheet-body is the only nested one.
          const allowed =
            el.classList.contains("sheet-body") ||
            el.getAttribute("data-scroll-region") === "sheet-body" ||
            el.id === "main" ||
            el.classList.contains("page-wrap") ||
            el.getAttribute("data-scroll-region") === "app-main";
          if (!allowed) {
            uniqPush(scrollers.vertical, {
              selector: describe(el),
              scrollHeight: el.scrollHeight,
              clientHeight: el.clientHeight,
            });
          }
        }
        if ((ox === "auto" || ox === "scroll" || ox === "overlay") && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) {
          uniqPush(scrollers.horizontal, {
            selector: describe(el),
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            classes: [...el.classList].slice(0, 3),
          });
        }
      }

      /* ---------------- mobile-native computed checks ---------------- */
      const sample = (selector, limit = 12) => [...document.querySelectorAll(selector)].filter(isVisible).slice(0, limit);
      // Only true interactive controls are sampled: a static .chip is identity content,
      // not a tap target, so it keeps normal text selection and default touch-action.
      const controls = sample(
        "button, a[href], [role=button], [role=tab], [role=switch], summary, .filter",
      );
      const controlTouchAction = controls.map((el) => ({
        selector: describe(el),
        touchAction: styleOf(el).touchAction,
      }));
      const controlUserSelect = controls.map((el) => ({
        selector: describe(el),
        userSelect: styleOf(el).userSelect || styleOf(el).webkitUserSelect,
        webkitUserSelect: styleOf(el).webkitUserSelect,
      }));
      const textFields = sample("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select", 30).map((el) => ({
        selector: describe(el),
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute("type") || null,
        fontSize: parseFloat(styleOf(el).fontSize),
        fontSizeRaw: styleOf(el).fontSize,
      }));

      const findShell = () => {
        const candidates = [
          document.querySelector('[data-testid="app-shell"]'),
          document.querySelector(".app"),
          document.querySelector("#root > div"),
          document.querySelector("#root > *"),
        ].filter(Boolean);
        return candidates[0] || null;
      };
      const shell = findShell();
      const tabbar = document.querySelector('[data-testid="tabbar"], .tabbar');
      const topbar = document.querySelector('[data-testid="topbar"], .topbar');
      const sidebar = document.querySelector(".site-nav");
      const main = document.querySelector("#main, main");
      const mainStyle = main ? styleOf(main) : null;
      const lastContent = document.querySelector('[data-testid="page-hari-ini"], main > *, .page');
      const mobileNative = {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        pointerCoarse: matchMedia("(pointer: coarse)").matches,
        hoverNone: matchMedia("(hover: none)").matches,
        tapHighlightColor: styleOf(root).webkitTapHighlightColor,
        tapHighlightColorBody: body ? styleOf(body).webkitTapHighlightColor : null,
        overscrollBehaviorHtml: styleOf(root).overscrollBehavior,
        overscrollBehaviorBody: body ? styleOf(body).overscrollBehavior : null,
        shell: shell
          ? {
              selector: describe(shell),
              height: Math.round(shell.getBoundingClientRect().height),
              computedHeight: styleOf(shell).height,
            }
          : null,
        supportsDvh: CSS.supports("height", "100dvh"),
        tabbar: tabbar
          ? {
              selector: describe(tabbar),
              visible: isVisible(tabbar),
              rect: rectOf(tabbar),
              paddingBottom: styleOf(tabbar).paddingBottom,
            }
          : null,
        topbar: topbar
          ? {
              selector: describe(topbar),
              paddingTop: styleOf(topbar).paddingTop,
              rect: rectOf(topbar),
            }
          : null,
        sidebar: sidebar
          ? { visible: isVisible(sidebar), width: Math.round(rectOf(sidebar).width) }
          : null,
        mainPaddingBottom: mainStyle ? mainStyle.paddingBottom : null,
        pagePaddingBottom: document.querySelector(".page") ? styleOf(document.querySelector(".page")).paddingBottom : null,
        pageWrapPaddingBottom: document.querySelector(".page-wrap")
          ? styleOf(document.querySelector(".page-wrap")).paddingBottom
          : null,
        stickyFoot: document.querySelector(".sticky-foot")
          ? {
              selector: describe(document.querySelector(".sticky-foot")),
              rect: rectOf(document.querySelector(".sticky-foot")),
              position: styleOf(document.querySelector(".sticky-foot")).position,
            }
          : null,
        lastContentBottom: lastContent ? Math.round(rectOf(lastContent).bottom) : null,
        controls: { touchAction: controlTouchAction, userSelect: controlUserSelect },
        textFields,
        viewportMeta: document.querySelector('meta[name="viewport"]')?.getAttribute("content") || null,
        htmlLang: root.getAttribute("lang"),
        theme: {
          htmlDataTheme: root.getAttribute("data-theme"),
          canvas: styleOf(root).getPropertyValue("--canvas").trim(),
          bodyBackground: body ? styleOf(body).backgroundColor : null,
          themeColorMetas: [...document.querySelectorAll('meta[name="theme-color"]')].map((meta) => ({
            media: meta.getAttribute("media"),
            content: meta.getAttribute("content"),
          })),
        },
      };

      /* ---------------- skip link / landmarks ---------------- */
      const skipLink = document.querySelector('[data-testid="skip-link"], .skip-link, a[href="#main"]');
      const landmarks = {
        main: Boolean(document.querySelector("#main, main")),
        nav: document.querySelectorAll("nav, aside.site-nav, [role=navigation]").length,
        header: Boolean(document.querySelector("header, [role=banner]")),
        skipLink: skipLink ? describe(skipLink) : null,
        mainTabIndex: main ? main.getAttribute("tabindex") : null,
      };

      return {
        url: location.href,
        pathname: location.pathname,
        title: document.title,
        bodyText: (body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 1500),
        h1s,
        tapTargets,
        iconButtons,
        overflow,
        scrollers,
        mobileNative,
        landmarks,
        counts: {
          buttons: document.querySelectorAll("button").length,
          links: document.querySelectorAll("a[href]").length,
          sections: document.querySelectorAll("section, .section").length,
          cards: document.querySelectorAll(".card").length,
          testIds: [...new Set([...document.querySelectorAll("[data-testid]")].map((el) => el.getAttribute("data-testid")))],
        },
      };
    },
    {
      mobile: Boolean(viewport.mobile),
      innerWidthExpected: viewport.width,
      tapMin: TAP_MIN,
    },
  );
}

/** Turn the raw snapshot into contract checks. */
export function pageAuditChecks(raw, { stateId, stateName, viewport, theme, context = "main" }) {
  const checks = [];
  // Shell layout breakpoint is 56rem (896px), not the touch-emulation breakpoint:
  // 768px is a touch-less tablet but still uses the mobile top-bar + tab-bar shell.
  const shellMobile = (viewport.shell || (viewport.width < 896 ? "mobile" : "desktop")) === "mobile";
  const scope = { state: stateId, viewport: viewport.id, theme };
  const add = (name, status, detail, evidence = null) =>
    checks.push({ section: "runtime", name, status, detail, evidence, ...scope });

  // 1. One h1 per screen.
  const visibleH1 = raw.h1s.filter((h1) => h1.visible);
  add(
    "One h1 per screen",
    visibleH1.length === 1 ? "PASS" : "FAIL",
    `visible h1 count=${visibleH1.length}${visibleH1.length ? `: ${visibleH1.map((h) => h.text).join(" | ")}` : ""}`,
    { h1s: raw.h1s },
  );

  // 2. Effective 44px tap targets.
  const hardOffenders = raw.tapTargets.offenders;
  const inlineOffenders = raw.tapTargets.inlineLinkOffenders;
  const worst = hardOffenders
    .slice(0, 8)
    .map((item) => `${item.selector} ${item.width}×${item.height}`)
    .join("; ");
  add(
    "Tap targets ≥44×44 CSS px",
    hardOffenders.length === 0 && inlineOffenders.length === 0 ? "PASS" : "FAIL",
    `${raw.tapTargets.total} interactive targets scanned; ${hardOffenders.length} control(s) and ${inlineOffenders.length} inline link(s) under 44px${worst ? ` — ${worst}` : ""}`,
    { offenders: hardOffenders, inlineLinkOffenders: inlineOffenders },
  );

  // 3. Icon-only controls must have an accessible name AND aria-label.
  add(
    "Icon-only buttons labelled",
    raw.iconButtons.unlabelled.length === 0 && raw.iconButtons.missingAriaLabel.length === 0 ? "PASS" : "FAIL",
    `${raw.iconButtons.total} button(s); ${raw.iconButtons.unlabelled.length} with no accessible name; ${raw.iconButtons.missingAriaLabel.length} icon-only without aria-label`,
    raw.iconButtons,
  );

  // 4. Horizontal overflow.
  const docOverflow = raw.overflow.documentScrollWidth - raw.overflow.innerWidth;
  add(
    "No horizontal overflow",
    docOverflow <= 1 && raw.overflow.escapedElements.length === 0 ? "PASS" : "FAIL",
    `scrollWidth=${raw.overflow.documentScrollWidth} innerWidth=${raw.overflow.innerWidth} (Δ${docOverflow}px), ${raw.overflow.escapedElements.length} escaped element(s)`,
    raw.overflow,
  );

  // 5. Nested scrollers (vertical allowed only in the sheet body).
  add(
    "No nested vertical scrollers",
    raw.scrollers.vertical.length === 0 ? "PASS" : "FAIL",
    `${raw.scrollers.vertical.length} nested vertical scroller(s) outside .sheet-body`,
    raw.scrollers.vertical,
  );

  // 6. Horizontal scrollers: none on mobile; desktop only for table-wrap.
  const disallowedHorizontal = raw.scrollers.horizontal.filter((scroller) => {
    if (!viewport.mobile) return !scroller.classes.includes("table-wrap");
    return true;
  });
  add(
    "No horizontal scrollers",
    disallowedHorizontal.length === 0 ? "PASS" : "FAIL",
    `${raw.scrollers.horizontal.length} horizontal scroller(s)${disallowedHorizontal.length ? `, ${disallowedHorizontal.length} disallowed (${disallowedHorizontal.map((s) => s.selector).join(", ")})` : ""}`,
    raw.scrollers.horizontal,
  );

  // 7. Theme actually resolves. Accept either an explicit `data-theme` or a resolved
  // `--canvas` matching the requested theme (the provider may expose resolved theme).
  const resolvedTheme = raw.mobileNative.theme;
  const htmlTheme = resolvedTheme.htmlDataTheme;
  const canvas = (resolvedTheme.canvas || "").trim().toLowerCase();
  // The shared token `--canvas` (light #f4f6f8, dark #0a0a0a).
  const expectedCanvas = theme === "dark" ? "#0a0a0a" : "#f4f6f8";
  const canvasMatches = canvas === expectedCanvas;
  const themeOk =
    htmlTheme === theme || ((htmlTheme === "system" || htmlTheme === null) && canvasMatches);
  add(
    "Theme applied",
    themeOk ? "PASS" : "FAIL",
    `requested=${theme} html[data-theme]=${htmlTheme ?? "null"} --canvas=${resolvedTheme.canvas || "(unset)"} expected=${expectedCanvas}`,
    resolvedTheme,
  );

  // 8. theme-color metas exist and are consistent with the active theme.
  const metas = resolvedTheme.themeColorMetas;
  const luminance = (hex) => {
    const match = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim());
    if (!match) return null;
    const value = parseInt(match[1], 16);
    const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => channel / 255);
    return channels.reduce((sum, channel) => sum + channel, 0) / 3;
  };
  const luminances = metas.map((meta) => luminance(meta.content));
  const allValidHex = metas.length >= 2 && luminances.every((value) => value !== null);
  const consistent = allValidHex && (theme === "dark" ? luminances.some((value) => value < 0.5) : luminances.some((value) => value > 0.5));
  add(
    "theme-color metas valid for theme",
    consistent ? "PASS" : "FAIL",
    `metas=${JSON.stringify(metas)} lum=${luminances.map((value) => (value === null ? "invalid" : value.toFixed(2))).join(",")}`,
    metas,
  );

  // 9. Landmarks/skip link.
  add(
    "Landmarks + skip link",
    raw.landmarks.main && raw.landmarks.skipLink ? "PASS" : "FAIL",
    `main=${raw.landmarks.main} skipLink=${raw.landmarks.skipLink || "missing"} navs=${raw.landmarks.nav}`,
    raw.landmarks,
  );

  // Tap highlight + overscroll are global base styles, checked at every width.
  add(
    "Tap highlight transparent",
    /rgba\(0, 0, 0, 0\)|transparent/i.test(raw.mobileNative.tapHighlightColor || "") ? "PASS" : "FAIL",
    `html -webkit-tap-highlight-color=${raw.mobileNative.tapHighlightColor}`,
    { tapHighlightColor: raw.mobileNative.tapHighlightColor, body: raw.mobileNative.tapHighlightColorBody },
  );
  add(
    "overscroll-behavior: none (html+body)",
    (raw.mobileNative.overscrollBehaviorHtml || "").includes("none") &&
      (raw.mobileNative.overscrollBehaviorBody || "").includes("none")
      ? "PASS"
      : "FAIL",
    `html=${raw.mobileNative.overscrollBehaviorHtml} body=${raw.mobileNative.overscrollBehaviorBody}`,
    { html: raw.mobileNative.overscrollBehaviorHtml, body: raw.mobileNative.overscrollBehaviorBody },
  );

  if (shellMobile) {
    // 10. 16px text fields on touch. Only required when the pointer is actually coarse
    // (or the browser is touch-emulated): a fine-pointer tablet at 768px legitimately
    // keeps the desktop 15px --text-field size from tokens.css.
    const smallFields = raw.mobileNative.textFields.filter((field) => field.fontSize < 16 - 0.01);
    const touchFieldApplies = raw.mobileNative.pointerCoarse || Boolean(viewport.mobile);
    const touchFieldStatus =
      raw.mobileNative.textFields.length === 0 || !touchFieldApplies || smallFields.length === 0
        ? "PASS"
        : "FAIL";
    add(
      "Touch text fields ≥16px",
      touchFieldStatus,
      `pointer: coarse=${raw.mobileNative.pointerCoarse}; ${raw.mobileNative.textFields.length} field(s) sampled; ${smallFields.length} under 16px${smallFields.length ? ` — ${smallFields.slice(0, 6).map((field) => `${field.selector}=${field.fontSizeRaw}`).join("; ")}` : ""}${!touchFieldApplies && smallFields.length ? " (fine pointer: 15px is the sanctioned desktop field size)" : ""}`,
      { fields: raw.mobileNative.textFields, pointerCoarse: raw.mobileNative.pointerCoarse },
    );

    // 13. App shell height = dvh (no 100vh bug). The auth layout (LoginShell) is
    // deliberately not the signed-in app shell, so this is not applicable there.
    const shell = raw.mobileNative.shell;
    if (context === "anonymous") {
      add(
        "App shell fills dynamic viewport",
        "SKIP",
        "auth layout (LoginShell) intentionally has no signed-in .app shell; bypassed for the /masuk state",
      );
    } else {
      const shellHeight = shell?.height ?? null;
      const shellDelta = shellHeight === null ? null : Math.abs(shellHeight - raw.mobileNative.innerHeight);
      add(
        "App shell fills dynamic viewport",
        shell && shellDelta !== null && shellDelta <= 2 ? "PASS" : "FAIL",
        `shell=${shell?.selector || "not found"} height=${shell?.computedHeight || "?"} (${shellHeight ?? "?"}px) innerHeight=${raw.mobileNative.innerHeight} Δ=${shellDelta}`,
        shell,
      );
    }

    // 14. Bottom tab bar at the viewport bottom; content padded above it.
    const tabbar = raw.mobileNative.tabbar;
    if (context === "anonymous") {
      add(
        "Tab bar pinned to bottom + content padding",
        "SKIP",
        "auth layout (LoginShell) intentionally has no bottom tab bar; bypassed for the /masuk state",
      );
    } else {
      const tabbarBottomDelta = tabbar?.visible ? Math.abs(tabbar.rect.bottom - raw.mobileNative.innerHeight) : null;
      // Ponica keeps the tab-bar clearance on the shell's scroll region
      // (#main.page-wrap, the internal-scroll variant of the shared document scroll),
      // so a page that does not own a sticky footer can legitimately report 0 on
      // .page while the scroller itself pads the bar. Take the larger of both.
      const pagePadding = Math.max(
        parseFloat(raw.mobileNative.pagePaddingBottom || "0"),
        parseFloat(raw.mobileNative.pageWrapPaddingBottom || "0"),
      );
      const sticky = raw.mobileNative.stickyFoot;
      const stickyFlush =
        sticky && tabbar?.visible ? Math.abs(sticky.rect.bottom - tabbar.rect.top) <= 3 : false;
      // A sticky action footer must end flush above the bar; every other page needs
      // real bottom padding so the last row is never hidden by the fixed tab bar.
      const clearanceOk = sticky ? stickyFlush : pagePadding >= 8;
      add(
        "Tab bar pinned to bottom + content clearance",
        tabbar?.visible && tabbarBottomDelta !== null && tabbarBottomDelta <= 2 && clearanceOk ? "PASS" : "FAIL",
        `tabbar bottomΔ=${tabbarBottomDelta} height=${Math.round(tabbar?.rect.height || 0)}px; page padding-bottom=${raw.mobileNative.pagePaddingBottom}; scroller padding-bottom=${raw.mobileNative.pageWrapPaddingBottom}; sticky footer=${sticky ? `${sticky.selector} bottom=${Math.round(sticky.rect.bottom)} tabbarTop=${Math.round(tabbar?.rect.top)} flush=${stickyFlush}` : "none"}`,
        { tabbar, pagePaddingBottom: raw.mobileNative.pagePaddingBottom, pageWrapPaddingBottom: raw.mobileNative.pageWrapPaddingBottom, stickyFoot: sticky },
      );
    }

    // 15. touch-action: manipulation on controls (sample).
    const touchActionBad = raw.mobileNative.controls.touchAction.filter((item) => !/(manipulation)/.test(item.touchAction || ""));
    add(
      "touch-action: manipulation on controls",
      raw.mobileNative.controls.touchAction.length === 0 ? "WARN" : touchActionBad.length === 0 ? "PASS" : "FAIL",
      `${raw.mobileNative.controls.touchAction.length} control(s) sampled; ${touchActionBad.length} not manipulation${touchActionBad.length ? ` — ${touchActionBad.slice(0, 5).map((item) => item.selector).join(", ")}` : ""}`,
      { touchAction: raw.mobileNative.controls.touchAction },
    );

    // 16. control text is not selectable.
    const userSelectBad = raw.mobileNative.controls.userSelect.filter(
      (item) => item.userSelect !== "none" && item.webkitUserSelect !== "none",
    );
    add(
      "Controls are not text-selectable",
      raw.mobileNative.controls.userSelect.length === 0 ? "WARN" : userSelectBad.length === 0 ? "PASS" : "FAIL",
      `${raw.mobileNative.controls.userSelect.length} control(s) sampled; ${userSelectBad.length} selectable${userSelectBad.length ? ` — ${userSelectBad.slice(0, 5).map((item) => item.selector).join(", ")}` : ""}`,
      { userSelect: raw.mobileNative.controls.userSelect },
    );
  } else if (context === "anonymous") {
    add(
      "Desktop shell: sidebar visible, no tab bar",
      "SKIP",
      "auth layout (LoginShell) has no signed-in sidebar/tab bar; bypassed for the /masuk state",
    );
  } else {
    // Desktop shell: sidebar visible at ≥56rem, tab bar absent.
    const desktop = raw.mobileNative;
    add(
      "Desktop shell: sidebar visible, no tab bar",
      desktop.sidebar?.visible ? "PASS" : "FAIL",
      `sidebar=${desktop.sidebar ? `visible width=${desktop.sidebar.width}px` : "missing"}; tabbar=${desktop.tabbar ? `visible=${desktop.tabbar.visible}` : "absent"}; window=${desktop.innerWidth}px`,
      { sidebar: desktop.sidebar, tabbar: desktop.tabbar, lastContentBottom: desktop.lastContentBottom },
    );
  }

  return checks;
}

/** PWA metadata checks against the live page (manifest + service worker). */
export async function collectPwaAudit(page) {
  return page.evaluate(async () => {
    const viewportMeta = document.querySelector('meta[name="viewport"]')?.getAttribute("content") || null;
    const manifestHref = document.querySelector('link[rel="manifest"]')?.getAttribute("href") || null;
    const appleMeta = {
      capable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.getAttribute("content") || null,
      title: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.getAttribute("content") || null,
      statusBar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute("content") || null,
      touchIcon: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href") || null,
    };
    const themeColorMetas = [...document.querySelectorAll('meta[name="theme-color"]')].map((meta) => ({
      media: meta.getAttribute("media"),
      content: meta.getAttribute("content"),
    }));
    let manifest = null;
    let manifestError = null;
    if (manifestHref) {
      try {
        const response = await fetch(manifestHref, { cache: "no-store" });
        manifest = await response.json();
      } catch (error) {
        manifestError = String(error);
      }
    }
    const sw = { supported: "serviceWorker" in navigator, registration: null, error: null, controller: Boolean(navigator.serviceWorker?.controller) };
    if (sw.supported) {
      try {
        const registration = await Promise.race([
          navigator.serviceWorker.getRegistration(),
          new Promise((resolve) => setTimeout(() => resolve("timeout"), 8000)),
        ]);
        if (registration === "timeout") {
          sw.error = "getRegistration() timed out after 8s";
        } else if (registration) {
          sw.registration = {
            scope: registration.scope,
            active: registration.active?.state || null,
            installing: registration.installing?.state || null,
            waiting: registration.waiting?.state || null,
          };
        }
      } catch (error) {
        sw.error = String(error);
      }
    }
    return {
      url: location.href,
      htmlLang: document.documentElement.getAttribute("lang"),
      viewportMeta,
      manifestHref,
      manifestError,
      manifest,
      themeColorMetas,
      appleMeta,
      sw,
    };
  });
}

export function pwaAuditChecks(raw) {
  const checks = [];
  const add = (name, status, detail, evidence = null) =>
    checks.push({ section: "pwa", name, status, detail, evidence });

  const viewport = raw.viewportMeta || "";
  add(
    "Viewport meta: cover + zoomable",
    viewport.includes("width=device-width") &&
      viewport.includes("viewport-fit=cover") &&
      !viewport.includes("user-scalable=no") &&
      !viewport.includes("maximum-scale")
      ? "PASS"
      : "FAIL",
    `content="${viewport}"`,
    { viewportMeta: raw.viewportMeta },
  );

  add(
    "html lang set",
    /^[a-z]{2}(-[A-Za-z]+)?$/.test(raw.htmlLang || "") ? "PASS" : "FAIL",
    `html[lang]="${raw.htmlLang}"`,
  );

  const metas = raw.themeColorMetas || [];
  add(
    "Light+dark theme-color metas present",
    metas.length >= 2 && metas.some((meta) => (meta.media || "").includes("light")) && metas.some((meta) => (meta.media || "").includes("dark"))
      ? "PASS"
      : "FAIL",
    JSON.stringify(metas),
    metas,
  );

  add(
    "Apple meta tags",
    raw.appleMeta?.capable === "yes" && Boolean(raw.appleMeta?.title) && Boolean(raw.appleMeta?.touchIcon)
      ? "PASS"
      : "FAIL",
    JSON.stringify(raw.appleMeta),
    raw.appleMeta,
  );

  const manifest = raw.manifest;
  const icons = manifest?.icons || [];
  const sizes = new Set(icons.map((icon) => icon.sizes));
  add(
    "Manifest linked and parsed",
    Boolean(manifest) && Boolean(raw.manifestHref) ? "PASS" : "FAIL",
    raw.manifestError ? `manifest fetch error: ${raw.manifestError}` : `href=${raw.manifestHref}`,
    manifest
      ? {
          name: manifest.name,
          short_name: manifest.short_name,
          start_url: manifest.start_url,
          display: manifest.display,
          theme_color: manifest.theme_color,
          icons: icons.length,
          screenshots: (manifest.screenshots || []).length,
        }
      : null,
  );
  add(
    "Manifest icons 192+512 (+maskable)",
    sizes.has("192x192") && sizes.has("512x512") && icons.some((icon) => icon.purpose === "maskable")
      ? "PASS"
      : "FAIL",
    `declared sizes=${[...sizes].join(", ") || "none"}`,
    icons,
  );
  const screenshots = manifest?.screenshots || [];
  const narrow = screenshots.find((shot) => shot.form_factor === "narrow");
  const wide = screenshots.find((shot) => shot.form_factor === "wide");
  add(
    "Manifest screenshots 390×844 + 1440×900",
    narrow?.sizes === "390x844" && wide?.sizes === "1440x900" ? "PASS" : "FAIL",
    `narrow=${narrow?.sizes || "missing"} wide=${wide?.sizes || "missing"}`,
    screenshots,
  );

  add(
    "Service worker registered",
    raw.sw?.supported && raw.sw?.registration ? "PASS" : "FAIL",
    raw.sw?.error
      ? raw.sw.error
      : raw.sw?.registration
        ? `scope=${raw.sw.registration.scope} active=${raw.sw.registration.active}`
        : "no registration returned",
    raw.sw,
  );

  return checks;
}

/** Keyboard focus visibility on the first N tabbable elements. */
export async function collectKeyboardAudit(page, { sampleSize = 8 } = {}) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    document.body.focus();
  });
  const samples = [];
  for (let index = 0; index < sampleSize; index += 1) {
    await page.keyboard.press("Tab");
    const sample = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const style = getComputedStyle(el);
      const describeEl = () => {
        const parts = [el.tagName.toLowerCase()];
        const testid = el.getAttribute?.("data-testid");
        if (testid) parts.push(`[data-testid=${testid}]`);
        const classes = [...(el.classList || [])].slice(0, 2);
        if (classes.length) parts.push(`.${classes.join(".")}`);
        return parts.join("");
      };
      return {
        selector: describeEl(),
        text: (el.innerText || el.getAttribute?.("aria-label") || "").trim().slice(0, 50),
        outlineWidth: parseFloat(style.outlineWidth) || 0,
        outlineStyle: style.outlineStyle,
        outlineColor: style.outlineColor,
        boxShadow: style.boxShadow,
        matchesFocusVisible: el.matches(":focus-visible"),
      };
    });
    if (sample) samples.push(sample);
  }
  return { samples };
}

export function keyboardAuditChecks(raw, { viewportId }) {
  const checks = [];
  const add = (name, status, detail, evidence = null) =>
    checks.push({ section: "a11y", name, status, detail, evidence, viewport: viewportId });
  const samples = raw.samples || [];
  const missing = samples.filter(
    (sample) => sample.matchesFocusVisible && sample.outlineWidth < 2 && /^none$/.test(sample.boxShadow || "none"),
  );
  add(
    "Visible :focus-visible ring",
    samples.length === 0 ? "WARN" : missing.length === 0 ? "PASS" : "FAIL",
    `${samples.length} focus stop(s) sampled; ${missing.length} without a ≥2px outline or shadow${missing.length ? ` — ${missing.map((sample) => sample.selector).join(", ")}` : ""}`,
    samples,
  );
  const firstIsSkip = /skip-link/.test(samples[0]?.selector || "");
  add(
    "Skip link is first tab stop",
    samples.length === 0 ? "WARN" : firstIsSkip ? "PASS" : "FAIL",
    `first tabbable=${samples[0]?.selector || "none"}`,
    samples.slice(0, 2),
  );
  return checks;
}

/**
 * Reduced-motion audit (semantics agreed with the Lead after the native-interaction pass):
 * under `prefers-reduced-motion: reduce` —
 *   1. every animation with `animation-name != none` must be opacity-only keyframes and
 *      ≤200 ms (spatial properties transform/translate/rotate/scale are forbidden);
 *   2. every computed transition-duration must be ≤20 ms (the base rule collapses these).
 * Non-reduced motion expectations are unchanged and covered elsewhere.
 * Keyframes are read from `document.styleSheets` (CSSKeyframesRule) so the check is
 * evidence-based rather than a name allowlist.
 */
export async function collectReducedMotionAudit(page) {
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(true))));
  const raw = await page.evaluate(() => {
    const forbiddenProps = /^(transform|translate|rotate|scale)$/;
    const keyframes = {};
    const visitRules = (rules) => {
      for (const rule of rules) {
        try {
          if (rule.type === 7 /* CSSKeyframesRule */ || (typeof CSSKeyframesRule !== "undefined" && rule instanceof CSSKeyframesRule)) {
            const props = new Set();
            for (const keyframe of rule.cssRules) {
              const style = keyframe.style;
              for (let index = 0; index < style.length; index += 1) props.add(style[index].toLowerCase());
            }
            keyframes[rule.name] = { props: [...props], text: rule.cssText.slice(0, 260) };
          } else if (rule.cssRules) {
            visitRules(rule.cssRules);
          }
        } catch {
          /* a rule we cannot introspect is skipped; element-level evidence still fails */
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        visitRules(sheet.cssRules);
      } catch {
        /* cross-origin sheet */
      }
    }

    const durationSeconds = (value) =>
      String(value || "0s")
        .split(",")
        .map((part) => {
          const trimmed = part.trim();
          const numeric = Number.parseFloat(trimmed) || 0;
          return /ms\s*$/.test(trimmed) ? numeric / 1000 : numeric;
        });

    const samples = [];
    for (const el of document.querySelectorAll("body *")) {
      if (samples.length >= 120) break;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const style = getComputedStyle(el);
      const animationName = style.animationName;
      const names =
        animationName && animationName !== "none"
          ? animationName.split(",").map((name) => name.trim()).filter(Boolean)
          : [];
      const animationDurationMax = Math.max(0, ...durationSeconds(style.animationDuration));
      const transitionDurationMax = Math.max(0, ...durationSeconds(style.transitionDuration));
      if (names.length === 0 && transitionDurationMax <= 0.0001) continue;
      const testid = el.getAttribute("data-testid");
      const classes = String(el.className || "").split(" ").filter(Boolean).slice(0, 3);
      samples.push({
        selector: `${el.tagName.toLowerCase()}${testid ? `[data-testid=${testid}]` : ""}${classes.length ? `.${classes.join(".")}` : ""}`,
        animationName,
        names,
        animationDurationMax: Math.round(animationDurationMax * 1_000_000) / 1_000_000,
        transitionDurationMax: Math.round(transitionDurationMax * 1_000_000) / 1_000_000,
        forbiddenKeyframes: names.flatMap((name) =>
          (keyframes[name]?.props || []).filter((prop) => forbiddenProps.test(prop)).map((prop) => `${name}:${prop}`),
        ),
        nonOpacityKeyframes: names.flatMap((name) =>
          (keyframes[name]?.props || []).filter((prop) => prop !== "opacity" && !forbiddenProps.test(prop)).map((prop) => `${name}:${prop}`),
        ),
        uninspectableKeyframes: names.filter((name) => !keyframes[name]),
      });
    }
    return { samples, keyframes, reduceMatches: matchMedia("(prefers-reduced-motion: reduce)").matches };
  });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  return raw;
}

export function reducedMotionChecks(raw, { viewportId }) {
  const scope = { viewport: viewportId };
  const animationOffenders = [];
  for (const sample of raw.samples || []) {
    for (const name of sample.names || []) {
      const problems = [];
      if (sample.animationDurationMax > 0.2 + 1e-6) {
        problems.push(`duration ${sample.animationDurationMax}s > 200ms`);
      }
      if (sample.uninspectableKeyframes.includes(name)) problems.push("keyframes not inspectable");
      const forbidden = (sample.forbiddenKeyframes || []).filter((entry) => entry.startsWith(`${name}:`));
      if (forbidden.length) problems.push(`spatial props [${forbidden.map((entry) => entry.split(":")[1]).join(",")}]`);
      const nonOpacity = (sample.nonOpacityKeyframes || []).filter((entry) => entry.startsWith(`${name}:`));
      if (nonOpacity.length) problems.push(`non-opacity props [${nonOpacity.map((entry) => entry.split(":")[1]).join(",")}]`);
      if (problems.length) animationOffenders.push(`${sample.selector} ${name}: ${problems.join("; ")}`);
    }
  }
  const transitionOffenders = (raw.samples || [])
    .filter((sample) => sample.transitionDurationMax > 0.02 + 1e-6)
    .map((sample) => `${sample.selector} transition-duration=${sample.transitionDurationMax}s`);
  return [
    {
      section: "a11y",
      name: "Reduced motion: animations opacity-only ≤200ms",
      status: raw.reduceMatches && animationOffenders.length === 0 ? "PASS" : "FAIL",
      detail: `reduce media matched=${raw.reduceMatches}; ${(raw.samples || []).length} animated/transitioning element(s) sampled; ${animationOffenders.length} violation(s)${animationOffenders.length ? ` — ${animationOffenders.slice(0, 6).join(" | ")}` : ""}`,
      evidence: {
        reduceMatches: raw.reduceMatches,
        offenders: animationOffenders.slice(0, 20),
        animatedSamples: (raw.samples || []).filter((sample) => (sample.names || []).length > 0).slice(0, 20),
        keyframes: Object.fromEntries(Object.entries(raw.keyframes || {}).slice(0, 20)),
      },
      ...scope,
    },
    {
      section: "a11y",
      name: "Reduced motion: transitions collapse ≤20ms",
      status: raw.reduceMatches && transitionOffenders.length === 0 ? "PASS" : "FAIL",
      detail: `${transitionOffenders.length} element(s) keep a transition above 20ms under reduce${transitionOffenders.length ? ` — ${transitionOffenders.slice(0, 6).join(" | ")}` : ""}`,
      evidence: { offenders: transitionOffenders.slice(0, 20) },
      ...scope,
    },
  ];
}

export { TAP_MIN };
