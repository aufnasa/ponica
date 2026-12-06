/**
 * Shared configuration for the Ponica QA harness.
 *
 * Everything here is path/port/param plumbing only — no app logic. The harness is
 * deliberately dependency-free apart from `puppeteer-core` (root devDependency) and
 * Node 22 built-ins; a browser is never downloaded.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));

/** Worker assets directory: wrangler serves `../web/dist`, so a build must precede a run. */
export const WEB_DIST = path.join(REPO_ROOT, "apps/web/dist");
export const WEB_PUBLIC = path.join(REPO_ROOT, "apps/web/public");
export const WEB_SRC = path.join(REPO_ROOT, "apps/web/src");
export const WORKER_DIR = path.join(REPO_ROOT, "apps/worker");
export const SCREENSHOTS_DIR = path.join(WEB_PUBLIC, "screenshots");
export const DOCS_DIR = path.join(REPO_ROOT, "docs");
export const QA_REPORT_FILE = path.join(DOCS_DIR, "qa-report.md");

/**
 * Local persistence for the QA run. Kept separate from the dev/worker default
 * (`apps/worker/.wrangler/state`) so QA never mutates another agent's local D1.
 */
export const QA_STATE_DIR = path.join(WORKER_DIR, ".wrangler/qa-state");
export const QA_STATE_DIR_REL = ".wrangler/qa-state";

/** QA-only port. 8787 belongs to the Lead dev server, 8790 to the backend smoke port. */
export const APP_PORT = 8791;
export const BASE_URL = `http://127.0.0.1:${APP_PORT}`;

/** Evidence lives outside git (see design-system §12). */
export const ARTIFACTS_DIR = path.join(REPO_ROOT, "scripts/design/artifacts");

/**
 * Viewport matrix from design-system §1/§10. 390×844 and 1440×900 are also the
 * exact PWA install-screenshot sizes declared in vite.config.ts.
 */
export const VIEWPORTS = [
  { id: "320", width: 320, height: 568, mobile: true, shell: "mobile" },
  { id: "375", width: 375, height: 812, mobile: true, shell: "mobile" },
  { id: "390", width: 390, height: 844, mobile: true, shell: "mobile" },
  { id: "430", width: 430, height: 932, mobile: true, shell: "mobile" },
  { id: "768", width: 768, height: 1024, mobile: false, shell: "mobile" },
  { id: "1024", width: 1024, height: 768, mobile: false, shell: "desktop" },
  { id: "1440", width: 1440, height: 900, mobile: false, shell: "desktop" },
];

export const MOBILE_MAX_WIDTH = 430;
/** Shell layout breakpoint from design-system §5: mobile <56rem (896px), desktop ≥56rem. */
export const SHELL_DESKTOP_MIN_WIDTH = 896;

export const THEMES = ["light", "dark"];

/** The single owner test account the audit seeds. Never a production address. */
export const QA_ACCOUNT = {
  email: "qa-owner@ponica.test",
  /** >= the shared PASSWORD_MIN_LENGTH (12). */
  password: "PonicaQaPass123!",
  name: "QA Owner",
};

/**
 * Owner-provisioned household members used by the API fixture.
 * - QA_MEMBER stays `invited` so the audit can render the create-password + invite-code step.
 * - QA_CLAIMED_MEMBER is claimed with its one-time invite token at seed time, proving the
 *   token-gated claim path without relying on the browser.
 */
export const QA_MEMBER = {
  email: "qa-member@ponica.test",
  password: "PonicaMemberPass123!",
  name: "QA Member",
};
export const QA_CLAIMED_MEMBER = {
  email: "qa-claimed@ponica.test",
  password: "PonicaClaimPass123!",
  name: "QA Claimed Member",
};

/**
 * PBKDF2 iterations for the isolated QA Worker: just above the Worker's 100 000 minimum,
 * so hashing stays fast on a laptop while the production floor is still enforced.
 */
export const QA_PASSWORD_ITERATIONS = 100_000;

export function envFlag(name, defaultValue = false) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return defaultValue;
  return !["0", "false", "no", "off"].includes(raw.toLowerCase());
}

export function envList(name) {
  const raw = process.env[name];
  if (!raw) return null;
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Served app must be same-origin with the API; everything is http://127.0.0.1:8791. */
export function appUrl(routePath = "/") {
  return new URL(routePath, `${BASE_URL}/`).toString();
}

/** Wait helper shared by poll loops (no external dependency). */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
