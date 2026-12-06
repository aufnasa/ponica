/**
 * QA result model: one flat list of checks, a compact PASS/FAIL table, and a
 * deterministic summary. Nothing here interprets app behaviour.
 */

export const STATUS = {
  PASS: "PASS",
  FAIL: "FAIL",
  WARN: "WARN",
  SKIP: "SKIP",
  BLOCKED: "BLOCKED",
};

const STATUS_ORDER = ["PASS", "FAIL", "WARN", "SKIP", "BLOCKED"];

export class QaResults {
  constructor(section) {
    this.section = section;
    this.startedAt = new Date().toISOString();
    this.checks = [];
    this.meta = {};
  }

  add(check) {
    const status = STATUS[check.status] ? check.status : STATUS.FAIL;
    const record = {
      id: check.id || `${this.section}:${this.checks.length + 1}`,
      section: check.section || this.section,
      name: check.name || "(unnamed check)",
      status,
      detail: check.detail || "",
      evidence: check.evidence === undefined ? null : check.evidence,
      state: check.state || null,
      viewport: check.viewport || null,
      theme: check.theme || null,
      at: new Date().toISOString(),
    };
    this.checks.push(record);
    return record;
  }

  pass(name, detail = "", extra = {}) {
    return this.add({ name, status: STATUS.PASS, detail, ...extra });
  }
  fail(name, detail = "", extra = {}) {
    return this.add({ name, status: STATUS.FAIL, detail, ...extra });
  }
  warn(name, detail = "", extra = {}) {
    return this.add({ name, status: STATUS.WARN, detail, ...extra });
  }
  skip(name, detail = "", extra = {}) {
    return this.add({ name, status: STATUS.SKIP, detail, ...extra });
  }
  blocked(name, detail = "", extra = {}) {
    return this.add({ name, status: STATUS.BLOCKED, detail, ...extra });
  }

  addMany(checks) {
    for (const check of checks || []) this.add(check);
    return this;
  }

  summary() {
    const summary = { total: this.checks.length };
    for (const status of STATUS_ORDER) summary[status] = 0;
    for (const check of this.checks) summary[check.status] += 1;
    return summary;
  }

  failures() {
    return this.checks.filter((c) => c.status === STATUS.FAIL || c.status === STATUS.BLOCKED);
  }

  toJSON(extra = {}) {
    return {
      generatedAt: new Date().toISOString(),
      startedAt: this.startedAt,
      summary: this.summary(),
      meta: this.meta,
      checks: this.checks,
      ...extra,
    };
  }
}

export function aggregate(results) {
  const summary = { total: results.length };
  for (const status of STATUS_ORDER) summary[status] = 0;
  for (const check of results) summary[check.status] = (summary[check.status] || 0) + 1;
  return summary;
}

export function shortStatus(status) {
  return status === "PASS" ? "pass" : status === "FAIL" ? "FAIL" : status.toLowerCase();
}

function oneLine(text, max = 160) {
  if (!text) return "";
  const flat = String(text).replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Compact ASCII table for the terminal. */
export function printTable(checks, { title = "QA results", only = null } = {}) {
  const rows = only ? checks.filter((check) => only.includes(check.status)) : checks;
  if (rows.length === 0) {
    console.log(`\n${title}: no checks`);
    return;
  }
  const header = ["STATUS", "SECTION", "CHECK", "DETAIL"];
  const data = rows.map((check) => [
    check.status,
    check.section,
    check.state ? `${check.name} [${check.state}${check.theme ? `/${check.theme}` : ""}]` : check.name,
    oneLine(check.detail),
  ]);
  const widths = header.map((cell, index) =>
    Math.max(cell.length, ...data.map((row) => String(row[index]).length)),
  );
  const line = (cells) => cells.map((cell, index) => String(cell).padEnd(widths[index])).join("  ");
  console.log(`\n── ${title} ─────────────────────────────────────────────`);
  console.log(line(header));
  console.log(widths.map((width) => "─".repeat(width)).join("  "));
  for (const row of data) console.log(line(row));
  console.log("");
}

/** Print the failing checks only — the part a human must act on. */
export function printFailures(checks, { limit = 60 } = {}) {
  const failures = checks.filter((c) => c.status === STATUS.FAIL || c.status === STATUS.BLOCKED);
  if (failures.length === 0) {
    console.log("No FAIL/BLOCKED checks.\n");
    return;
  }
  console.log(`\n── FAIL/BLOCKED (${failures.length}) ───────────────────────────`);
  for (const check of failures.slice(0, limit)) {
    const scope = [check.viewport, check.theme].filter(Boolean).join("/");
    console.log(`✗ [${check.status}] ${check.section} :: ${check.name}${scope ? ` (${scope})` : ""}`);
    if (check.detail) console.log(`    ${oneLine(check.detail, 400)}`);
  }
  if (failures.length > limit) console.log(`… and ${failures.length - limit} more (see JSON artifact)`);
  console.log("");
}

export function printSummary(checks, label = "Summary") {
  const summary = aggregate(checks);
  console.log(
    `${label}: ${summary.PASS} PASS · ${summary.FAIL} FAIL · ${summary.WARN} WARN · ${summary.SKIP} SKIP · ${summary.BLOCKED} BLOCKED (${summary.total} checks)`,
  );
  return summary;
}

export function hasRealFailures(checks) {
  return checks.some((check) => check.status === STATUS.FAIL || check.status === STATUS.BLOCKED);
}
