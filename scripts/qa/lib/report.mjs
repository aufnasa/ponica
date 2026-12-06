/**
 * Report generator: writes docs/qa-report.md from the latest run artifacts.
 *
 * Called by BOTH `audit.mjs` and `e2e.mjs`, so the report always reflects the newest
 * evidence available and honestly marks a section as "not run" when the other half has
 * not produced artifacts yet. It never invents a pass.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { QA_REPORT_FILE, REPO_ROOT } from "./config.mjs";

const AUDIT_FILE = "audit-latest.json";
const E2E_FILE = "e2e-latest.json";

function esc(text) {
  return String(text ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\n+/g, " ")
    .trim();
}

function cell(text, max = 220) {
  const flat = esc(text);
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function table(headers, rows, emptyText = "no rows") {
  if (!rows.length) return `_${emptyText}_\n`;
  const lines = [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map((value) => cell(value)).join(" | ")} |`),
  ];
  return `${lines.join("\n")}\n`;
}

function countByStatus(checks) {
  const summary = { total: checks.length, PASS: 0, FAIL: 0, WARN: 0, SKIP: 0, BLOCKED: 0 };
  for (const check of checks) summary[check.status] = (summary[check.status] || 0) + 1;
  return summary;
}

function groupSections(checks) {
  const groups = new Map();
  for (const check of checks) {
    if (!groups.has(check.section)) groups.set(check.section, []);
    groups.get(check.section).push(check);
  }
  return groups;
}

function gitInfo() {
  try {
    const head = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
    if (head.status !== 0) return null;
    const status = spawnSync("git", ["status", "--porcelain"], { cwd: REPO_ROOT, encoding: "utf8" });
    const dirty = status.status === 0 && status.stdout.trim().length > 0;
    return { rev: head.stdout.trim(), dirty };
  } catch {
    /* not a git checkout */
  }
  return null;
}

function statusIcon(status) {
  return status === "PASS" ? "PASS" : status === "FAIL" ? "**FAIL**" : status;
}

function readArtifact(artifacts, name) {
  return artifacts.readJson(name, null);
}

function renderE2E(e2e) {
  if (!e2e) {
    return "## E2E flow proof\n\n_Not run in the current artifacts — run `pnpm qa:e2e`._\n";
  }
  const checks = e2e.checks || [];
  const summary = countByStatus(checks);
  const rows = checks.map((check) => [
    check.name,
    statusIcon(check.status),
    check.detail,
    check.evidence ? cell(JSON.stringify(check.evidence), 180) : "",
  ]);
  const screenshots = e2e.screenshots || {};
  const publicShots = screenshots.public || [];
  const shotRows = publicShots.map((shot) => [
    `\`${shot.file || shot.name}\``,
    shot.size ? `${shot.size.width}×${shot.size.height}` : "?",
    `${shot.bytes ?? "?"} B`,
    shot.manifestReference || "—",
  ]);
  return `## E2E flow proof (puppeteer, real local worker)

Run: \`${e2e.generatedAt || "?"}\` · URL \`${e2e.meta?.baseUrl || "?"}\` · Chrome \`${e2e.meta?.chrome || "?"}\`

Summary: **${summary.PASS} PASS · ${summary.FAIL} FAIL · ${summary.WARN} WARN · ${summary.SKIP} SKIP · ${summary.BLOCKED} BLOCKED** (${summary.total} checks)

${table(["Step", "Result", "Evidence", "Details"], rows, "no e2e checks recorded")}
### Install screenshots (PWA manifest assets)

${table(["File", "PNG size", "Bytes", "Manifest reference"], shotRows, "no screenshots captured")}
${
  screenshots.verified
    ? `Manifest verification: ${screenshots.verified}.
`
    : ""
}
`;
}

function renderAudit(audit) {
  if (!audit) {
    return "## Design audit\n\n_Not run in the current artifacts — run `pnpm qa`._\n";
  }
  const checks = audit.checks || [];
  const summary = countByStatus(checks);
  const sections = groupSections(checks);
  const sectionRows = [...sections.entries()].map(([section, sectionChecks]) => {
    const counts = countByStatus(sectionChecks);
    return [section, counts.PASS, counts.FAIL, counts.WARN, `${counts.SKIP} / ${counts.BLOCKED}`];
  });

  const runtime = checks.filter((check) => check.section === "runtime");
  const stateList = audit.meta?.states || [];
  const viewports = audit.meta?.viewports || [];
  const themes = audit.meta?.themes || ["light", "dark"];
  const matrixRows = stateList.map((state) => {
    const row = [state.label || state.id];
    for (const viewport of viewports) {
      for (const theme of themes) {
        const bucket = runtime.filter(
          (check) => check.state === state.id && check.viewport === viewport.id && check.theme === theme,
        );
        if (!bucket.length) {
          row.push("–");
          continue;
        }
        const counts = countByStatus(bucket);
        row.push(counts.FAIL + counts.BLOCKED === 0 ? `✓ ${counts.PASS}` : `✗ ${counts.FAIL + counts.BLOCKED}/${bucket.length}`);
      }
    }
    return row;
  });
  const headers = ["State", ...viewports.flatMap((viewport) => themes.map((theme) => `${viewport.id} ${theme}`))];

  const failureGroups = new Map();
  for (const check of checks) {
    if (check.status !== "FAIL" && check.status !== "BLOCKED") continue;
    const key = `${check.section} :: ${check.name}`;
    if (!failureGroups.has(key)) failureGroups.set(key, []);
    failureGroups.get(key).push(check);
  }
  const failureRows = [...failureGroups.entries()].map(([key, failures]) => {
    const scopes = [
      ...new Set(
        failures
          .map((check) => [check.state, check.viewport, check.theme].filter(Boolean).join("/"))
          .filter(Boolean),
      ),
    ];
    const first = failures[0]?.detail || "";
    return [key, `${failures.length}`, scopes.slice(0, 8).join(", ") + (scopes.length > 8 ? ` +${scopes.length - 8}` : ""), first];
  });

  const staticChecks = checks.filter((check) => check.section?.startsWith("static-"));
  const runtimeChecks = checks.filter((check) => check.section === "runtime");
  const pwaChecks = checks.filter((check) => check.section === "pwa" || check.section === "a11y");

  return `## Design audit (state × viewport × theme, live app)

Run: \`${audit.generatedAt || "?"}\` · URL \`${audit.meta?.baseUrl || "?"}\` · Chrome \`${audit.meta?.chrome || "?"}\` · fixture: ${audit.meta?.fixtureSummary || "seeded QA owner + 2 systems + 3 batches"}

Summary: **${summary.PASS} PASS · ${summary.FAIL} FAIL · ${summary.WARN} WARN · ${summary.SKIP} SKIP · ${summary.BLOCKED} BLOCKED** (${summary.total} checks)

### Checks by section

${table(["Section", "PASS", "FAIL", "WARN", "SKIP / BLOCKED"], sectionRows)}

### State matrix (PASS count or FAIL count/present checks per viewport+theme)

${table(headers, matrixRows, "runtime checks not collected")}
### Runtime failures (grouped)

${table(["Check", "Count", "Where", "First detail"], failureRows, "no runtime failures")}
### PWA + accessibility checks

${table(
  ["Check", "Result", "Detail"],
  pwaChecks.map((check) => [check.name, statusIcon(check.status), check.detail]),
  "no PWA/a11y checks",
)}
### Static audits (source / i18n / manifest)

${table(
  ["Check", "Result", "Detail"],
  staticChecks.map((check) => [check.name, statusIcon(check.status), check.detail]),
  "no static checks",
)}
${audit.meta?.blocker ? `**Blocked:** ${esc(audit.meta.blocker)}\n` : ""}
`;
}

function renderVerdict(audit, e2e) {
  const all = [...(audit?.checks || []), ...(e2e?.checks || [])];
  if (!audit && !e2e) return "**INCOMPLETE** — neither `pnpm qa` nor `pnpm qa:e2e` has produced artifacts yet.";
  const counts = countByStatus(all);
  const verdict = counts.FAIL > 0 || counts.BLOCKED > 0 ? "**FAIL**" : counts.WARN > 0 ? "**PASS (with warnings)**" : "**PASS**";
  return `${verdict} — ${counts.PASS} checks passed, ${counts.FAIL} failed, ${counts.BLOCKED} blocked, ${counts.WARN} warnings across ${counts.total} checks.`;
}

export function writeQaReport({ artifacts }) {
  const audit = readArtifact(artifacts, AUDIT_FILE);
  const e2e = readArtifact(artifacts, E2E_FILE);
  const chromeVersion = audit?.meta?.chrome || e2e?.meta?.chrome || "unknown";
  const nodeVersion = process.version;
  const rev = gitInfo();

  const content = `# Ponica design QA report

Generated by \`scripts/qa\` on ${new Date().toISOString()}.

**Verdict: ${renderVerdict(audit, e2e)}**

Environment: Node ${nodeVersion} · Chrome ${chromeVersion}${rev ? ` · repo ${rev.rev}${rev.dirty ? " (+ uncommitted working tree at run time)" : ""}` : ""} · app served by local \`wrangler dev\` on \`http://127.0.0.1:8791\` with \`DEV_MOCK_AI=1\` (QA run only; never production).
Latest audit: ${audit ? `\`${audit.generatedAt}\`` : "_not run_"} · Latest e2e: ${e2e ? `\`${e2e.generatedAt}\`` : "_not run_"}.
Evidence artifacts: \`scripts/design/artifacts/\` (gitignored). Published install screenshots: \`apps/web/public/screenshots/\`.

> This report is generated from machine evidence only. Every PASS below comes from a check
> whose evidence is stored in the artifacts JSON; no check is hand-marked.

${renderE2E(e2e)}
${renderAudit(audit)}
## How to reproduce

\`\`\`bash
# clean QA state + build + migrate + audit in headless Chrome
pnpm qa

# e2e flow proof + install screenshots + this report
pnpm qa:e2e

# useful env knobs
QA_VIEWPORTS=390,1440 pnpm qa        # subset of viewports
QA_STATES=hari-ini,tetapan pnpm qa   # subset of states
QA_KEEP_STATE=1 pnpm qa              # keep .wrangler/qa-state for debugging
QA_NO_BUILD=1 pnpm qa                # reuse existing apps/web/dist
QA_VERBOSE=1 pnpm qa                 # stream child-process logs
\`\`\`

Ports: the harness owns **8791** and kills its own child process group on exit.
8787 belongs to the Lead's dev server and 8790 to the backend smoke port; the harness never
touches them.

## Known limits

- No physical iOS/Android device is attached in this environment: safe-area insets, keyboard
  insets, installed-PWA status bar and rubber-band scrolling are covered by static + emulated
  checks only (documented as pending in \`docs/implementation-notes.md\` §6/§8).
- Screenshots are captured from the real local app with real seeded API data; they are not
  hand-edited.
`;

  fs.mkdirSync(path.dirname(QA_REPORT_FILE), { recursive: true });
  fs.writeFileSync(QA_REPORT_FILE, content, "utf8");
  return { file: QA_REPORT_FILE, bytes: Buffer.byteLength(content) };
}

export const REPORT_ARTIFACT_FILES = { AUDIT_FILE, E2E_FILE };
