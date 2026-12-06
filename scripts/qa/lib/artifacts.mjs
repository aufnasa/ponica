/**
 * Artifact writer for evidence: JSON, logs, screenshots and the stable "latest" JSON
 * files the report generator reads.
 *
 * Everything lands in `scripts/design/artifacts/` (gitignored) except the PWA install
 * screenshots, which are published files under `apps/web/public/screenshots/`.
 */
import fs from "node:fs";
import path from "node:path";
import { ARTIFACTS_DIR, REPO_ROOT } from "./config.mjs";

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function timestampId(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function relFromRepo(absPath) {
  return path.relative(REPO_ROOT, absPath).split(path.sep).join("/");
}

export class Artifacts {
  constructor(dir = ARTIFACTS_DIR) {
    this.dir = ensureDir(dir);
    this.runId = timestampId();
    this.written = [];
  }

  path(name) {
    return path.join(this.dir, name);
  }

  writeText(name, text) {
    const target = this.path(name);
    ensureDir(path.dirname(target));
    fs.writeFileSync(target, text, "utf8");
    this.written.push(relFromRepo(target));
    return target;
  }

  writeBuffer(name, buffer) {
    const target = this.path(name);
    ensureDir(path.dirname(target));
    fs.writeFileSync(target, buffer);
    this.written.push(relFromRepo(target));
    return target;
  }

  writeJson(name, value) {
    return this.writeText(name, `${JSON.stringify(value, null, 2)}\n`);
  }

  readJson(name, fallback = null) {
    try {
      return JSON.parse(fs.readFileSync(this.path(name), "utf8"));
    } catch {
      return fallback;
    }
  }

  /** Fetch + persist a page screenshot; returns the repo-relative path. */
  async screenshot(page, name, options = {}) {
    const buffer = await page.screenshot({
      type: "png",
      fullPage: options.fullPage ?? false,
      captureBeyondViewport: false,
      ...options,
    });
    const target = this.writeBuffer(name, buffer);
    return { file: target, rel: relFromRepo(target), buffer };
  }

  /** Save a screenshot into the published PWA folder and return its public URL path. */
  savePublicScreenshot(name, buffer) {
    const dir = path.join(REPO_ROOT, "apps/web/public/screenshots");
    ensureDir(dir);
    fs.writeFileSync(path.join(dir, name), buffer);
    return `/screenshots/${name}`;
  }
}

/** Copy published screenshots into the built `dist/` so the running server serves them. */
export function syncScreenshotsToDist({ publicDir, distDir, names }) {
  const results = [];
  for (const name of names) {
    const from = path.join(publicDir, "screenshots", name);
    const to = path.join(distDir, "screenshots", name);
    if (!fs.existsSync(from)) {
      results.push({ name, copied: false, reason: "missing in public/screenshots" });
      continue;
    }
    ensureDir(path.dirname(to));
    fs.copyFileSync(from, to);
    results.push({ name, copied: true, to: relFromRepo(to) });
  }
  return results;
}
