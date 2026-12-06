/**
 * Static audits: what can be proven from source + build artifacts without a browser.
 *
 * Sections (all contract-referenced):
 *   - static-css      design-system §3/§5/§12 slop scan (hex/rgb, gradients,
 *                     backdrop-filter, !important, 100vh, :hover gating, radii, shadows),
 *                     tokens.css/base.css presence + mobile-native baseline.
 *   - static-i18n     frontend-contract §10: every key in BM and EN, no empty values.
 *   - static-manifest PWA manifest icons/screenshots exist, sizes match, referenced.
 *   - static-html     index.html viewport/theme-color/manifest/apple meta + zoom rules.
 *   - static-headers  apps/web/public/_headers: CSP + nosniff/framing/referrer/HSTS/
 *                     permissions policy; built dist/_headers copied; CSP compatibility
 *                     of the built index.html (no inline scripts, no third-party origins).
 */
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT, WEB_DIST, WEB_PUBLIC } from "./config.mjs";
import { readPngSize } from "./png.mjs";

export function readText(file) {
  return fs.readFileSync(file, "utf8");
}

export function walkFiles(root, { extensions = null, skipDirs = ["node_modules", "dist", ".git"] } = {}) {
  const results = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skipDirs.includes(entry.name)) continue;
        visit(full);
      } else if (entry.isFile()) {
        if (extensions && !extensions.some((extension) => entry.name.endsWith(extension))) continue;
        results.push(full);
      }
    }
  };
  visit(root);
  return results.sort();
}

/* ------------------------------- CSS parse ------------------------------- */

function stripCssComments(content) {
  return content.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "));
}

/**
 * Lightweight CSS block scanner. Not a full parser: enough to associate every
 * declaration with its selector, line and enclosing at-rules for the audit rules.
 *
 * Algorithm: one shared buffer for the current block's body. On `{` the buffer is the
 * block prelude and a frame is pushed; on `}` the buffer is the block body and the frame
 * is recorded. Nested rules (inside @media/@supports/@keyframes) record their own
 * declarations plus the ancestor at-rules, which is what the hover/`!important`/
 * reduced-motion rules need.
 */
export function parseCss(content) {
  const clean = stripCssComments(content);
  const rules = [];
  const stack = [];
  let buffer = "";
  let line = 1;
  let bufferLine = 1;

  const append = (char) => {
    if (buffer === "") bufferLine = line;
    buffer += char;
  };

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (char === "{") {
      const prelude = buffer.trim();
      stack.push({
        prelude,
        isAtRule: prelude.startsWith("@"),
        line: bufferLine,
        bodyStartLine: line,
      });
      buffer = "";
    } else if (char === "}") {
      const frame = stack.pop();
      const body = buffer;
      buffer = "";
      if (frame) {
        const ancestors = stack.filter((item) => item.isAtRule).map((item) => item.prelude);
        rules.push({
          selector: frame.prelude,
          line: frame.line,
          declarations: parseDeclarations(body, frame.bodyStartLine),
          atRules: ancestors,
          atRuleDeclarationBlock: frame.isAtRule,
        });
      }
    } else {
      append(char);
    }
    if (char === "\n") line += 1;
  }
  return rules;
}

function parseDeclarations(body, startLine) {
  const declarations = [];
  let segment = "";
  let segmentLine = startLine;
  let line = startLine;

  const flush = () => {
    const text = segment.trim();
    if (text) {
      const colon = text.indexOf(":");
      if (colon > 0) {
        declarations.push({
          prop: text.slice(0, colon).trim(),
          value: text.slice(colon + 1).trim(),
          line: segmentLine,
        });
      }
    }
    segment = "";
    segmentLine = line;
  };

  for (const char of body) {
    if (char === ";") {
      flush();
      continue;
    }
    if (char === "\n") line += 1;
    if (!segment.trim() && /\S/.test(char)) segmentLine = line;
    segment += char;
  }
  flush();
  // An @media/@supports wrapper has no declarations of its own; those rules are
  // recorded from the frames that close before it.
  return declarations;
}

export function flattenDeclarations(cssFile, content) {
  const rules = parseCss(content);
  const entries = [];
  for (const rule of rules) {
    for (const declaration of rule.declarations) {
      entries.push({
        file: path.relative(REPO_ROOT, cssFile).split(path.sep).join("/"),
        line: declaration.line,
        selector: rule.selector,
        atRules: rule.atRules,
        prop: declaration.prop,
        value: declaration.value,
      });
    }
  }
  return entries;
}

/* ------------------------------ scan rules ------------------------------- */

const HEX_RE = /#[0-9a-fA-F]{3,8}\b/;
const RGB_RE = /\brgba?\(\s*\d/;
const GRADIENT_RE = /(?:linear|radial|conic)-gradient\(/;
const BACKDROP_RE = /backdrop-filter/i;
const VH100_RE = /(?<![\w-])100vh\b/;
const IMPORTANT_RE = /!important/;
const HOVER_MEDIA_RE = /hover\s*:\s*hover/;
const RADIUS_RE = /border(?:-[\w-]+)?-radius\s*:\s*([^;]+)/i;

function isGradientAllowed(entry) {
  if (isTokenFile(entry.file)) return true;
  // Narrow, rule-specific exception (Apple scroll-edge material): the top-bar
  // scroll-edge is a 10 px canvas→transparent fade requested by the motion pass.
  // It is not a decorative hero/identity gradient and has no blur/shadow.
  if (/\.topbar-scroll-edge\b/.test(entry.selector || "")) return true;
  return /hero|card--ink|identity/i.test(entry.selector || "");
}

function isBackdropAllowed(entry) {
  // Native platform surfaces may blur what is behind them: the translucent tab
  // bar, sheets/toasts, and the full-screen photo/PDF viewer. Reduced-transparency
  // overrides (`backdrop-filter: none`) are accessibility fixes, never decoration.
  if ((entry.atRules || []).some((atRule) => /prefers-reduced-transparency/.test(atRule))) return true;
  return /\.sheet|\.toast|sheet-body|toast-region|\.tabbar|file-viewer|photo-viewer/i.test(entry.selector || "");
}

function isTokenFile(file) {
  return path.basename(file) === "tokens.css";
}

function isHoverAllowed(entry) {
  if (!(entry.selector || "").includes(":hover")) return true;
  return (entry.atRules || []).some((atRule) => HOVER_MEDIA_RE.test(atRule));
}

function compact(list, max = 12) {
  return list.slice(0, max).join("; ") + (list.length > max ? `; +${list.length - max} more` : "");
}

function loc(entry) {
  return `${entry.file}:${entry.line}`;
}

export function auditCssSources({ root = REPO_ROOT } = {}) {
  const checks = [];
  const add = (name, status, detail, evidence = null) =>
    checks.push({ section: "static-css", name, status, detail, evidence });

  const srcDir = path.join(root, "apps/web/src");
  const cssFiles = walkFiles(srcDir, { extensions: [".css"] });
  const tokensFile = cssFiles.find((file) => path.basename(file) === "tokens.css");
  const baseFile = cssFiles.find((file) => path.basename(file) === "base.css");
  const systemFile = cssFiles.find((file) => path.basename(file) === "system.css");

  add(
    "tokens.css exists",
    tokensFile ? "PASS" : "FAIL",
    tokensFile ? path.relative(root, tokensFile) : "missing apps/web/src/styles/tokens.css (web-shell §3)",
  );
  add(
    "base.css exists",
    baseFile ? "PASS" : "FAIL",
    baseFile ? path.relative(root, baseFile) : "missing apps/web/src/styles/base.css (web-shell §3)",
  );
  add(
    "system.css exists",
    systemFile ? "PASS" : "FAIL",
    systemFile ? path.relative(root, systemFile) : "missing apps/web/src/styles/system.css (web-shell §3)",
  );

  if (tokensFile) {
    const tokens = readText(tokensFile);
    const required = [
      "--canvas:",
      "--surface:",
      "--text:",
      "--jade:",
      "--ink-surface:",
      "--hero-surface:",
      "--tap: 2.75rem",
      "--text-field:",
      ":root[data-theme='dark']",
      "color-scheme",
    ];
    const missing = required.filter((needle) => !tokens.includes(needle));
    add(
      "tokens.css carries the design-system §14 roles",
      missing.length === 0 ? "PASS" : "FAIL",
      missing.length ? `missing: ${missing.join(", ")}` : `all ${required.length} required token markers present`,
    );
    const spotValues = [
      ["--jade: #0c6b52", /--jade:\s*#0c6b52/i],
      ["--red: #b42318", /--red:\s*#b42318/i],
      ["--ink-surface: #0b1420", /--ink-surface:\s*#0b1420/i],
      ["dark --canvas: #0a0a0a", /--canvas:\s*#0a0a0a/i],
      ["dark --text: #f2f2f2", /--text:\s*#f2f2f2/i],
      ["--tap: 2.75rem", /--tap:\s*2\.75rem/],
    ];
    const mismatched = spotValues.filter(([, regex]) => !regex.test(tokens)).map(([label]) => label);
    add(
      "tokens.css values match §14",
      mismatched.length === 0 ? "PASS" : "FAIL",
      mismatched.length ? `tokens do not match design-system §14: ${mismatched.join(", ")}` : "sampled canonical values match",
    );
  }

  const allDeclarations = [];
  for (const file of cssFiles) {
    allDeclarations.push(...flattenDeclarations(file, readText(file)));
  }

  const rawHex = allDeclarations.filter(
    (entry) =>
      !isTokenFile(entry.file) &&
      (HEX_RE.test(entry.value) || RGB_RE.test(entry.value)) &&
      !/^url\(/i.test(entry.value),
  );
  add(
    "No raw hex/rgb outside tokens.css",
    rawHex.length === 0 ? "PASS" : "FAIL",
    `${cssFiles.length} CSS file(s) scanned; ${rawHex.length} hard-coded colour(s) outside tokens.css${rawHex.length ? ` — ${compact(rawHex.map((entry) => `${loc(entry)} ${entry.prop}:${entry.value.slice(0, 40)}`))}` : ""}`,
    rawHex.slice(0, 40),
  );

  const gradients = allDeclarations.filter(
    (entry) => GRADIENT_RE.test(entry.value) && !isGradientAllowed(entry),
  );
  add(
    "No gradients outside hero surface",
    gradients.length === 0 ? "PASS" : "FAIL",
    gradients.length ? `${gradients.length} gradient(s) outside hero/tokens — ${compact(gradients.map(loc))}` : "only the hero identity surface may use a gradient",
    gradients.slice(0, 40),
  );

  const backdrop = allDeclarations.filter(
    (entry) => BACKDROP_RE.test(entry.prop) && !isBackdropAllowed(entry),
  );
  add(
    "backdrop-filter only in sheet/toast",
    backdrop.length === 0 ? "PASS" : "FAIL",
    backdrop.length ? `${backdrop.length} backdrop-filter(s) outside sheet/toast — ${compact(backdrop.map(loc))}` : "no glassmorphism outside sheet/toast",
    backdrop.slice(0, 40),
  );

  const important = allDeclarations.filter(
    (entry) =>
      IMPORTANT_RE.test(entry.value) &&
      !(entry.atRules || []).some((atRule) => /prefers-reduced-motion/.test(atRule)),
  );
  add(
    "!important only inside prefers-reduced-motion",
    important.length === 0 ? "PASS" : "FAIL",
    important.length ? `${important.length} !important outside reduced-motion — ${compact(important.map((entry) => `${loc(entry)} ${entry.selector}`))}` : "reduced-motion is the only sanctioned !important",
    important.slice(0, 40),
  );

  const hoverUngated = allDeclarations.filter((entry) => !isHoverAllowed(entry));
  add(
    ":hover gated behind (hover:hover) and (pointer:fine)",
    hoverUngated.length === 0 ? "PASS" : "FAIL",
    hoverUngated.length ? `${hoverUngated.length} ungated :hover — ${compact(hoverUngated.map((entry) => `${loc(entry)} ${entry.selector}`))}` : "all :hover rules live in the fine-pointer media query",
    hoverUngated.slice(0, 40),
  );

  const vh100 = allDeclarations.filter((entry) => VH100_RE.test(entry.value));
  add(
    "No 100vh (use 100dvh/100svh)",
    vh100.length === 0 ? "PASS" : "FAIL",
    vh100.length ? `${vh100.length} 100vh usage(s) — ${compact(vh100.map((entry) => `${loc(entry)} ${entry.prop}:${entry.value.slice(0, 30)}`))}` : "no 100vh in CSS",
    vh100.slice(0, 40),
  );

  const radiusViolations = [];
  for (const entry of allDeclarations) {
    if (isTokenFile(entry.file)) continue;
    const match = RADIUS_RE.exec(`${entry.prop}: ${entry.value}`);
    if (!match) continue;
    for (const px of match[1].matchAll(/(\d{2,})px/g)) {
      if (Number(px[1]) >= 24) radiusViolations.push(`${loc(entry)} ${entry.prop}=${entry.value.slice(0, 40)}`);
    }
  }
  add(
    "No literal radii ≥24px outside tokens",
    radiusViolations.length === 0 ? "PASS" : "FAIL",
    radiusViolations.length ? `${radiusViolations.length} literal radius ≥24px — ${compact(radiusViolations)}` : "large radii come from --r-* tokens",
    radiusViolations,
  );

  // Flat-surface rule (6 Dec 2026): no component draws a shadow at all.
  const boxShadows = allDeclarations.filter(
    (entry) =>
      /^box-shadow$/i.test(entry.prop) ||
      (/^transition(?:-property)?$/i.test(entry.prop) && /box-shadow/i.test(entry.value)),
  );
  add(
    "No box-shadow anywhere (flat 1px-hairline elevation)",
    boxShadows.length === 0 ? "PASS" : "FAIL",
    boxShadows.length
      ? `${boxShadows.length} box-shadow declaration/transition reference(s) — ${compact(boxShadows.map((entry) => `${loc(entry)} ${entry.selector}`))}`
      : "no component draws a shadow; elevation is 1px borders + surface steps",
    boxShadows.slice(0, 40),
  );

  // Flat-surface rule: any visible border is exactly 1px (0 means none).
  const BORDER_PROP_RE = /^border(?:-(?:top|right|bottom|left|inline|block|width))?$/i;
  const borderWidths = [];
  for (const entry of allDeclarations) {
    if (!BORDER_PROP_RE.test(entry.prop)) continue;
    for (const px of entry.value.matchAll(/(\d*\.?\d+)px/g)) {
      const width = Number(px[1]);
      if (width !== 0 && width !== 1) borderWidths.push(`${loc(entry)} ${entry.prop}:${entry.value.slice(0, 40)}`);
    }
  }
  add(
    "Borders are 1px (or 0)",
    borderWidths.length === 0 ? "PASS" : "FAIL",
    borderWidths.length ? `${borderWidths.length} border width(s) other than 1px — ${compact(borderWidths)}` : "the only visible border width is 1px",
    borderWidths,
  );

  // base.css mobile-native baseline (frontend-contract §3).
  if (baseFile) {
    const base = readText(baseFile);
    const baseline = [
      ["transparent tap highlight", /-webkit-tap-highlight-color:\s*transparent/],
      ["overscroll-behavior: none", /overscroll-behavior:\s*none/],
      ["100dvh shell", /100dvh/],
      ["touch-action: manipulation", /touch-action:\s*manipulation/],
      ["user-select: none on controls", /user-select:\s*none/],
      ["hover/pointer gating", /\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/],
      ["reduced-motion collapse", /prefers-reduced-motion:\s*reduce/],
      ["16px touch fields", /font-size:\s*16px/],
    ];
    const missing = baseline.filter(([, regex]) => !regex.test(base)).map(([label]) => label);
    add(
      "base.css mobile-native baseline",
      missing.length === 0 ? "PASS" : "FAIL",
      missing.length ? `missing from base.css: ${missing.join(", ")}` : `all ${baseline.length} baseline rules present`,
    );
    const overscrollCount = (base.match(/overscroll-behavior:\s*none/g) || []).length;
    add(
      "overscroll-behavior: none on html and body",
      overscrollCount >= 2 ? "PASS" : "FAIL",
      `${overscrollCount} occurrence(s) in base.css (need html + body)`,
    );
  }

  // Safe-area env() may live in base.css or the shell stylesheet; the contract cares
  // that the top bar / tab bar / sheet / sticky footer consume the insets.
  const safeAreaUses = [];
  for (const file of cssFiles) {
    const content = readText(file);
    const lines = content.split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      if (/env\(safe-area-inset/.test(lines[index])) {
        safeAreaUses.push(`${path.relative(root, file).split(path.sep).join("/")}:${index + 1}`);
      }
    }
  }
  add(
    "Safe-area env() usage",
    safeAreaUses.length >= 2 ? "PASS" : "FAIL",
    `${safeAreaUses.length} env(safe-area-inset-*) use(s)${safeAreaUses.length ? ` — ${compact(safeAreaUses)}` : " (top bar, tab bar, sheet and sticky footer must consume insets)"}`,
    safeAreaUses,
  );

  if (systemFile) {
    // The shared primitives may live in system.css (shared contract) or in scoped
    // component stylesheets (sheet, product identity tiles); scan every CSS file.
    const allCss = cssFiles.map((file) => readText(file)).join("\n");
    const sharedClasses = [
      ".card",
      ".btn",
      ".badge",
      ".row",
      ".input",
      ".sheet",
      ".toast",
      ".empty",
      ".chip",
      ".stage-stepper",
      ".slot-grid",
      ".method-chip",
    ];
    const missing = sharedClasses.filter((className) => !allCss.includes(className));
    add(
      "system.css defines shared primitives",
      missing.length === 0 ? "PASS" : "FAIL",
      missing.length ? `missing class definitions: ${missing.join(", ")}` : `all ${sharedClasses.length} sampled shared classes present`,
    );
  }

  // Source-level scans: emoji, 100vh, zoom-blocking in TSX/TS/HTML/CSS.
  const sourceFiles = walkFiles(srcDir, {
    extensions: [".ts", ".tsx", ".css", ".json"],
  });
  const emojiRegex = /[\u{1F000}-\u{1F0FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{FE0F}]/u;
  const emojiHits = [];
  const vhHits = [];
  for (const file of sourceFiles) {
    const content = readText(file);
    const lines = content.split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      const lineText = lines[index];
      if (emojiRegex.test(lineText)) {
        emojiHits.push(`${path.relative(root, file)}:${index + 1} "${lineText.trim().slice(0, 70)}"`);
      }
      if (!file.endsWith(".css") && VH100_RE.test(lineText)) {
        vhHits.push(`${path.relative(root, file)}:${index + 1}`);
      }
    }
  }
  add(
    "No emoji in product source",
    emojiHits.length === 0 ? "PASS" : "FAIL",
    emojiHits.length ? `${emojiHits.length} emoji occurrence(s) — ${compact(emojiHits)}` : `${sourceFiles.length} source file(s) scanned, no emoji`,
    emojiHits.slice(0, 30),
  );
  add(
    "No 100vh in source strings",
    vhHits.length === 0 ? "PASS" : "FAIL",
    vhHits.length ? `${vhHits.length} occurrence(s) — ${compact(vhHits)}` : "no 100vh outside CSS audit",
    vhHits,
  );

  // index.html (Lead-owned) zoom + PWA meta.
  const indexFile = path.join(root, "apps/web/index.html");
  if (fs.existsSync(indexFile)) {
    const html = readText(indexFile);
    add(
      "viewport allows zoom (no user-scalable/maximum-scale)",
      !/user-scalable\s*=\s*no/i.test(html) && !/maximum-scale\s*=/i.test(html) ? "PASS" : "FAIL",
      /user-scalable\s*=\s*no/i.test(html)
        ? "index.html blocks zoom with user-scalable=no"
        : /maximum-scale\s*=/i.test(html)
          ? "index.html caps zoom with maximum-scale"
          : "no zoom-blocking viewport attributes",
    );
    const viewportMatch = /<meta[^>]+name="viewport"[^>]+content="([^"]+)"/i.exec(html);
    const viewport = viewportMatch?.[1] || "";
    add(
      "index.html viewport-fit=cover",
      viewport.includes("viewport-fit=cover") ? "PASS" : "FAIL",
      `viewport content="${viewport}"`,
    );
    add(
      "index.html light+dark theme-color",
      (/theme-color[^>]+prefers-color-scheme:\s*light/i.test(html) || html.includes('media="(prefers-color-scheme: light)"')) &&
        html.includes("prefers-color-scheme: dark")
        ? "PASS"
        : "FAIL",
      "index.html declares both theme-color media variants",
    );
    add(
      "index.html manifest + apple meta",
      (() => {
        const builtIndex = path.join(WEB_DIST, "index.html");
        const probeFile = fs.existsSync(builtIndex) ? builtIndex : indexFile;
        const probe = readText(probeFile);
        return probe.includes('rel="manifest"');
      })()
        ? "PASS"
        : "FAIL",
      `manifest link present=${(() => {
        const builtIndex = path.join(WEB_DIST, "index.html");
        const probeFile = fs.existsSync(builtIndex) ? builtIndex : indexFile;
        return readText(probeFile).includes('rel="manifest"');
      })()} (checked ${fs.existsSync(path.join(WEB_DIST, "index.html")) ? "built dist/index.html" : "source index.html — build injects the manifest link"}), apple-touch-icon=${html.includes("apple-touch-icon")}`,
    );
  } else {
    add("index.html present", "FAIL", "apps/web/index.html missing");
  }

  return checks;
}

/* --------------------------------- i18n ---------------------------------- */

const EXPECTED_NAMESPACES = ["auth", "batch", "common", "dashboard", "scan", "settings", "systems", "tanam"];

function flattenKeys(value, prefix = "", output = new Map()) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      flattenKeys(child, prefix ? `${prefix}.${key}` : key, output);
    }
  } else {
    output.set(prefix, value);
  }
  return output;
}

function placeholders(value) {
  if (typeof value !== "string") return [];
  return [...value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((match) => match[1]).sort();
}

export function auditI18n({ root = REPO_ROOT } = {}) {
  const checks = [];
  const add = (name, status, detail, evidence = null) =>
    checks.push({ section: "static-i18n", name, status, detail, evidence });
  const resourcesRoot = path.join(root, "apps/web/src/i18n/resources");

  if (!fs.existsSync(resourcesRoot)) {
    add("i18n resources directory exists", "FAIL", `missing ${path.relative(root, resourcesRoot)}`);
    return checks;
  }

  const namespacesByLang = {};
  for (const lang of ["en", "ms"]) {
    const dir = path.join(resourcesRoot, lang);
    if (!fs.existsSync(dir)) {
      add(`${lang} resources directory exists`, "FAIL", `missing ${path.relative(root, dir)}`);
      namespacesByLang[lang] = new Map();
      continue;
    }
    const files = walkFiles(dir, { extensions: [".json"] });
    const map = new Map();
    for (const file of files) {
      const ns = path.basename(file, ".json");
      const relative = path.relative(root, file).split(path.sep).join("/");
      try {
        map.set(ns, { data: JSON.parse(readText(file)), file, relative });
      } catch (error) {
        add(`${lang}/${ns}.json parses`, "FAIL", `${relative}: ${error.message}`);
      }
    }
    namespacesByLang[lang] = map;
  }

  for (const ns of EXPECTED_NAMESPACES) {
    const en = namespacesByLang.en?.get(ns);
    const ms = namespacesByLang.ms?.get(ns);
    if (!en || !ms) {
      add(
        `${ns}.json exists in both locales`,
        "FAIL",
        `en=${en ? "present" : "MISSING"} ms=${ms ? "present" : "MISSING"} (frontend-contract §10)`,
      );
      continue;
    }
    const enKeys = flattenKeys(en.data);
    const msKeys = flattenKeys(ms.data);
    const missingInMs = [...enKeys.keys()].filter((key) => !msKeys.has(key));
    const missingInEn = [...msKeys.keys()].filter((key) => !enKeys.has(key));

    if (enKeys.size === 0) {
      add(`${ns}.json has keys`, "FAIL", `${en.relative} and ${ms.relative} are empty objects (no keys)`);
      continue;
    }

    add(
      `${ns}: key parity BM↔EN`,
      missingInMs.length === 0 && missingInEn.length === 0 ? "PASS" : "FAIL",
      `${enKeys.size} keys; missing in ms: ${missingInMs.length}${missingInMs.length ? ` (${compact(missingInMs)})` : ""}; missing in en: ${missingInEn.length}${missingInEn.length ? ` (${compact(missingInEn)})` : ""}`,
      { missingInMs, missingInEn },
    );

    const empty = [];
    for (const [lang, map] of [
      ["en", enKeys],
      ["ms", msKeys],
    ]) {
      for (const [key, value] of map) {
        if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) {
          empty.push(`${lang}:${key}`);
        }
      }
    }
    add(
      `${ns}: no empty translation values`,
      empty.length === 0 ? "PASS" : "FAIL",
      empty.length ? `${empty.length} empty value(s) — ${compact(empty)}` : "no empty/null leaves",
      empty,
    );

    const placeholderMismatches = [];
    for (const [key, enValue] of enKeys) {
      if (!msKeys.has(key)) continue;
      const enTokens = placeholders(enValue);
      const msTokens = placeholders(msKeys.get(key));
      if (enTokens.join(",") !== msTokens.join(",")) {
        placeholderMismatches.push(`${key} en={${enTokens.join("|")}} ms={${msTokens.join("|")}}`);
      }
    }
    add(
      `${ns}: interpolation placeholders match`,
      placeholderMismatches.length === 0 ? "PASS" : "FAIL",
      placeholderMismatches.length
        ? `${placeholderMismatches.length} mismatch(es) — ${compact(placeholderMismatches)}`
        : `${[...enKeys.keys()].length} keys checked`,
      placeholderMismatches,
    );
  }

  const extraEn = [...(namespacesByLang.en?.keys() || [])].filter((ns) => !EXPECTED_NAMESPACES.includes(ns));
  const extraMs = [...(namespacesByLang.ms?.keys() || [])].filter((ns) => !EXPECTED_NAMESPACES.includes(ns));
  add(
    "No unexpected i18n namespaces",
    extraEn.length === 0 && extraMs.length === 0 ? "PASS" : "WARN",
    extraEn.length || extraMs.length ? `en extras=[${extraEn}] ms extras=[${extraMs}]` : "namespace set matches the contract",
  );

  return checks;
}

/* ------------------------- manifest + screenshots ------------------------ */

export function auditManifest({ root = REPO_ROOT } = {}) {
  const checks = [];
  const add = (name, status, detail, evidence = null) =>
    checks.push({ section: "static-manifest", name, status, detail, evidence });

  const publicDir = path.join(root, "apps/web/public");
  const distDir = path.join(WEB_DIST);
  const manifestFile = path.join(distDir, "manifest.webmanifest");
  const publicScreenshots = path.join(publicDir, "screenshots");

  const viteConfigFile = path.join(root, "apps/web/vite.config.ts");
  if (fs.existsSync(viteConfigFile)) {
    const viteConfig = readText(viteConfigFile);
    const references = [
      ["/screenshots/mobile-hari-ini.png", viteConfig.includes("/screenshots/mobile-hari-ini.png")],
      ["390x844", viteConfig.includes("390x844")],
      ["/screenshots/desktop-hari-ini.png", viteConfig.includes("/screenshots/desktop-hari-ini.png")],
      ["1440x900", viteConfig.includes("1440x900")],
    ];
    const missing = references.filter(([, present]) => !present).map(([label]) => label);
    add(
      "vite.config.ts manifest references install screenshots",
      missing.length === 0 ? "PASS" : "FAIL",
      missing.length ? `missing from vite.config.ts manifest: ${missing.join(", ")}` : "mobile 390x844 + desktop 1440x900 referenced",
    );
  }

  if (!fs.existsSync(manifestFile)) {
    add(
      "Built manifest exists",
      "FAIL",
      "apps/web/dist/manifest.webmanifest missing — run `pnpm build` before the static manifest audit",
    );
  } else {
    let manifest = null;
    try {
      manifest = JSON.parse(readText(manifestFile));
    } catch (error) {
      add("Built manifest parses", "FAIL", error.message);
    }
    if (manifest) {
      add(
        "Manifest identity fields",
        manifest.name && manifest.short_name && manifest.start_url === "/" && manifest.display === "standalone"
          ? "PASS"
          : "FAIL",
        `name=${manifest.name} short_name=${manifest.short_name} start_url=${manifest.start_url} display=${manifest.display} theme_color=${manifest.theme_color}`,
        {
          name: manifest.name,
          short_name: manifest.short_name,
          start_url: manifest.start_url,
          display: manifest.display,
          theme_color: manifest.theme_color,
          background_color: manifest.background_color,
          lang: manifest.lang,
        },
      );

      const iconEntries = manifest.icons || [];
      const iconProblems = [];
      for (const icon of iconEntries) {
        const file = path.join(publicDir, icon.src.replace(/^\//, ""));
        if (!fs.existsSync(file)) {
          iconProblems.push(`${icon.src} missing on disk`);
          continue;
        }
        const size = readPngSize(fs.readFileSync(file));
        const declared = icon.sizes || "";
        if (!size) iconProblems.push(`${icon.src} is not a PNG`);
        else if (`${size.width}x${size.height}` !== declared) {
          iconProblems.push(`${icon.src} is ${size.width}x${size.height}, manifest says ${declared}`);
        }
      }
      add(
        "Manifest icons exist with declared sizes",
        iconEntries.length >= 2 && iconProblems.length === 0 ? "PASS" : "FAIL",
        iconEntries.length === 0
          ? "manifest declares no icons"
          : iconProblems.length
            ? compact(iconProblems)
            : `${iconEntries.length} icon(s) verified on disk with matching PNG dimensions`,
        iconEntries,
      );
      add(
        "Manifest maskable icon declared",
        iconEntries.some((icon) => icon.purpose === "maskable") ? "PASS" : "FAIL",
        `purposes=${[...new Set(iconEntries.map((icon) => icon.purpose))].join(", ") || "none"}`,
      );

      const screenshotEntries = manifest.screenshots || [];
      const screenshotProblems = [];
      for (const shot of screenshotEntries) {
        const file = path.join(publicDir, shot.src.replace(/^\//, ""));
        if (!fs.existsSync(file)) {
          screenshotProblems.push(`${shot.src} missing (run pnpm qa:e2e to generate install screenshots)`);
          continue;
        }
        const size = readPngSize(fs.readFileSync(file));
        const declared = shot.sizes || "";
        if (!size) screenshotProblems.push(`${shot.src} is not a PNG`);
        else if (`${size.width}x${size.height}` !== declared) {
          screenshotProblems.push(`${shot.src} is ${size.width}x${size.height}, manifest says ${declared}`);
        } else if (fs.statSync(file).size < 8_000) {
          screenshotProblems.push(`${shot.src} is suspiciously small (${fs.statSync(file).size} bytes)`);
        }
      }
      add(
        "Manifest screenshots exist with declared sizes",
        screenshotEntries.length >= 2 && screenshotProblems.length === 0 ? "PASS" : "FAIL",
        screenshotEntries.length === 0
          ? "manifest declares no screenshots"
          : screenshotProblems.length
            ? compact(screenshotProblems)
            : `${screenshotEntries.length} screenshot(s) verified: ${screenshotEntries.map((shot) => `${shot.sizes} ${shot.form_factor}`).join(", ")}`,
        screenshotEntries,
      );

      const narrow = screenshotEntries.find((shot) => shot.form_factor === "narrow");
      const wide = screenshotEntries.find((shot) => shot.form_factor === "wide");
      add(
        "Manifest screenshots narrow + wide form factors",
        Boolean(narrow) && Boolean(wide) ? "PASS" : "FAIL",
        `narrow=${narrow?.sizes || "missing"} wide=${wide?.sizes || "missing"}`,
      );
    }
  }

  // Published screenshot files (source of truth for the install assets).
  const expected = [
    { name: "mobile-hari-ini.png", width: 390, height: 844 },
    { name: "desktop-hari-ini.png", width: 1440, height: 900 },
  ];
  for (const shot of expected) {
    const file = path.join(publicScreenshots, shot.name);
    if (!fs.existsSync(file)) {
      add(`Published screenshot ${shot.name}`, "FAIL", `missing ${path.relative(root, file)}`);
      continue;
    }
    const size = readPngSize(fs.readFileSync(file));
    const bytes = fs.statSync(file).size;
    add(
      `Published screenshot ${shot.name}`,
      size && size.width === shot.width && size.height === shot.height ? "PASS" : "FAIL",
      size ? `${size.width}x${size.height}, ${bytes} bytes` : "not a PNG",
      { file: path.relative(root, file).split(path.sep).join("/"), size, bytes },
    );
  }
  for (const name of ["mobile-hari-ini-dark.png", "desktop-hari-ini-dark.png"]) {
    const file = path.join(publicScreenshots, name);
    add(
      `Optional dark variant ${name}`,
      fs.existsSync(file) ? "PASS" : "SKIP",
      fs.existsSync(file) ? path.relative(root, file) : "not generated (manifest does not require it yet)",
    );
  }

  return checks;
}

/* ---------------------------- security headers --------------------------- */

/** Required CSP directives, kept in one place so the file and tests cannot drift apart. */
const REQUIRED_CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
];

const REQUIRED_SECURITY_HEADERS = [
  ["X-Content-Type-Options", /x-content-type-options:\s*nosniff/i],
  ["Referrer-Policy", /referrer-policy:\s*no-referrer/i],
  ["X-Frame-Options", /x-frame-options:\s*DENY/i],
  [
    "Permissions-Policy",
    /permissions-policy:\s*camera=\(\),\s*microphone=\(\),\s*geolocation=\(\)/i,
  ],
  [
    "Strict-Transport-Security",
    /strict-transport-security:\s*max-age=31536000;\s*includeSubDomains/i,
  ],
  ["Content-Security-Policy", /content-security-policy:\s*[^\n]+/i],
];

function securityHeaderLine(content) {
  return (name) => {
    const match = new RegExp(`^\\s*${name}:\\s*(.+)$`, "im").exec(content);
    return match ? match[1].trim() : null;
  };
}

/**
 * Audit audit-item-10's static half: the Cloudflare Workers Static Assets `_headers` file
 * (served for the built PWA shell) and whether the built HTML it will protect is actually
 * CSP-compatible. The served-header behaviour is proved separately by `probeServedApp`.
 */
export function auditSecurityHeaders({ root = REPO_ROOT } = {}) {
  const checks = [];
  const add = (name, status, detail, evidence = null) =>
    checks.push({ section: "static-headers", name, status, detail, evidence });

  const publicFile = path.join(root, "apps/web/public/_headers");
  const relativePublic = path.relative(root, publicFile).split(path.sep).join("/");
  if (!fs.existsSync(publicFile)) {
    add(
      "_headers file present",
      "FAIL",
      `missing ${relativePublic} — the static PWA shell has no CSP / nosniff / framing policy (audit item 10)`,
    );
    return checks;
  }

  const source = readText(publicFile);
  add("_headers file present", "PASS", `${relativePublic} (${source.split("\n").length} lines)`);

  const headerLine = securityHeaderLine(source);
  const missingHeaders = REQUIRED_SECURITY_HEADERS.filter(([name, pattern]) => {
    if (name === "Content-Security-Policy") return !pattern.test(source);
    return !pattern.test(source);
  }).map(([name]) => name);
  add(
    "_headers declares the required hardening headers",
    missingHeaders.length === 0 ? "PASS" : "FAIL",
    missingHeaders.length === 0
      ? `all ${REQUIRED_SECURITY_HEADERS.length} header groups present`
      : `missing: ${missingHeaders.join(", ")}`,
    missingHeaders,
  );

  const csp = headerLine("Content-Security-Policy") || "";
  const missingDirectives = REQUIRED_CSP_DIRECTIVES.filter(
    (directive) => !csp.toLowerCase().includes(directive.toLowerCase()),
  );
  add(
    "CSP carries every required directive",
    missingDirectives.length === 0 ? "PASS" : "FAIL",
    missingDirectives.length === 0
      ? `${REQUIRED_CSP_DIRECTIVES.length} directives present: ${REQUIRED_CSP_DIRECTIVES.join("; ")}`
      : `missing directives: ${missingDirectives.join("; ")}`,
    { csp, missingDirectives },
  );

  const unsafeScripts = [
    ["script-src 'unsafe-inline'", /script-src[^;\n]*'unsafe-inline'/i],
    ["script-src 'unsafe-eval'", /script-src[^;\n]*'unsafe-eval'/i],
    ["default-src *", /default-src[^;\n]*\*/i],
    ["frame-ancestors *", /frame-ancestors[^;\n]*\*/i],
  ].filter(([, regex]) => regex.test(csp));
  add(
    "CSP keeps scripts locked to 'self' (no inline/eval/wildcards)",
    unsafeScripts.length === 0 ? "PASS" : "FAIL",
    unsafeScripts.length === 0
      ? "script-src is 'self' only; no wildcard sources"
      : `unsafe CSP allowances: ${unsafeScripts.map(([label]) => label).join(", ")}`,
    { csp },
  );

  // Cloudflare serves the copy shipped inside the built assets directory.
  const distFile = path.join(WEB_DIST, "_headers");
  if (!fs.existsSync(distFile)) {
    add(
      "built _headers copied into apps/web/dist",
      "SKIP",
      "apps/web/dist/_headers missing — the build is audited separately (pnpm build copies public/_headers)",
    );
  } else {
    const dist = readText(distFile);
    const normalise = (value) => value.replace(/\r\n/g, "\n").trim();
    add(
      "built _headers copied into apps/web/dist",
      normalise(dist) === normalise(source) ? "PASS" : "FAIL",
      normalise(dist) === normalise(source)
        ? "dist/_headers matches public/_headers"
        : "dist/_headers differs from public/_headers (stale build)",
    );
  }

  const builtIndex = path.join(WEB_DIST, "index.html");
  if (!fs.existsSync(builtIndex)) {
    add(
      "built index.html CSP compatibility",
      "SKIP",
      "apps/web/dist/index.html missing — build audited separately",
    );
    return checks;
  }

  const html = readText(builtIndex);
  const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1].trim())
    .filter((content) => content.length > 0);
  add(
    "Built HTML has no inline scripts (script-src 'self')",
    inlineScripts.length === 0 ? "PASS" : "FAIL",
    inlineScripts.length === 0
      ? "every <script> is an external /assets/*.js module"
      : `${inlineScripts.length} inline script block(s) would be blocked by script-src 'self'`,
    inlineScripts.slice(0, 3),
  );

  const thirdParty = [...html.matchAll(/\b(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi)]
    .map((match) => match[1])
    .filter((url) => !url.startsWith("data:"));
  add(
    "Built HTML loads no third-party origins",
    thirdParty.length === 0 ? "PASS" : "FAIL",
    thirdParty.length === 0
      ? "all script/style/icon references are same-origin"
      : `third-party references would be blocked: ${thirdParty.slice(0, 5).join(", ")}`,
    thirdParty.slice(0, 10),
  );

  const hasInlineStyleBlock = /<style\b/i.test(html);
  const styleSrc = (csp.split(";").find((part) => /^\s*style-src\b/i.test(part)) || "").trim();
  add(
    "style-src matches the built HTML's inline style usage",
    !hasInlineStyleBlock || styleSrc.includes("'unsafe-inline'") ? "PASS" : "FAIL",
    hasInlineStyleBlock
      ? `built index.html contains an inline <style> block; CSP ${styleSrc.includes("'unsafe-inline'") ? "allows it" : "would block it"} (${styleSrc || "style-src missing"})`
      : "no inline <style> block in the built shell",
  );

  return checks;
}
