/**
 * Local app runner for the QA harness.
 *
 * Responsibilities:
 *   1. `pnpm build` (web dist consumed by the worker's static-assets binding)
 *   2. D1 migrations against an isolated QA persistence dir
 *   3. spawn `wrangler dev --port 8791 --persist-to .wrangler/qa-state`
 *   4. wait for `/api/health`, probe served assets
 *   5. tear the child down reliably (SIGTERM process group → SIGKILL), free the port
 *
 * Port 8791 is reserved for QA. 8787 belongs to the Lead dev server and 8790 to the
 * backend smoke test; this module never touches another agent's processes.
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  APP_PORT,
  BASE_URL,
  QA_PASSWORD_ITERATIONS,
  QA_STATE_DIR,
  QA_STATE_DIR_REL,
  REPO_ROOT,
} from "./config.mjs";
import { ensureDir, relFromRepo } from "./artifacts.mjs";
import { sleep } from "./config.mjs";

export class AppError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "AppError";
    this.details = details;
  }
}

let pnpmPath = null;
export function findPnpm() {
  if (pnpmPath) return pnpmPath;
  const explicit = process.env.PNPM_PATH;
  if (explicit && fs.existsSync(explicit)) {
    pnpmPath = explicit;
    return pnpmPath;
  }
  const fromPath = (process.env.PATH || "")
    .split(path.delimiter)
    .map((dir) => path.join(dir, "pnpm"))
    .find((candidate) => {
      try {
        return fs.existsSync(candidate) && fs.statSync(candidate).isFile();
      } catch {
        return false;
      }
    });
  pnpmPath = fromPath || "pnpm";
  return pnpmPath;
}

export function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

function killGroup(child, signal) {
  if (!child || child.pid === undefined) return false;
  try {
    // detached: true → the child leads its own process group; negative pid targets the group.
    process.kill(-child.pid, signal);
    return true;
  } catch {
    try {
      child.kill(signal);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Run a child process to completion with a log file + bounded tail.
 * Resolves `{ code, timedOut, stdout, stderr, logPath, tail }`; never throws on non-zero.
 */
export async function runCommand(command, args, options = {}) {
  const {
    cwd = REPO_ROOT,
    env = {},
    timeoutMs = 300_000,
    logPath = null,
    label = [command, ...args].join(" "),
    onLine = null,
  } = options;
  ensureDir(path.dirname(logPath || path.join(REPO_ROOT, "unused.log")));
  const logStream = logPath ? fs.createWriteStream(logPath, { flags: "w" }) : null;
  const tail = [];
  const pushLine = (line) => {
    tail.push(line);
    if (tail.length > 250) tail.shift();
    if (logStream) logStream.write(`${line}\n`);
    if (onLine) onLine(line);
  };
  pushLine(`$ ${label} (cwd=${cwd}) on ${new Date().toISOString()}`);

  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    pushLine(`[qa] TIMEOUT after ${timeoutMs}ms — killing process group`);
    killGroup(child, "SIGTERM");
    setTimeout(() => killGroup(child, "SIGKILL"), 5_000).unref?.();
  }, timeoutMs);

  const collect = (stream) => {
    let buffer = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        pushLine(line);
        if (process.env.QA_VERBOSE) process.stderr.write(`  │ ${line}\n`);
      }
    });
    stream.on("end", () => {
      if (buffer) pushLine(buffer);
    });
  };
  collect(child.stdout);
  collect(child.stderr);

  const result = await new Promise((resolve) => {
    child.once("error", (error) => {
      pushLine(`[qa] spawn error: ${error.message}`);
      resolve({ code: -1, error: error.message });
    });
    child.once("close", (code, signal) => {
      pushLine(`[qa] exit code=${code} signal=${signal}`);
      resolve({ code: code ?? -1, signal });
    });
  });

  clearTimeout(timer);
  await new Promise((resolve) => {
    if (!logStream) return resolve();
    logStream.end(resolve);
  });
  return {
    code: result.code,
    signal: result.signal,
    timedOut,
    error: result.error,
    logPath,
    tail: tail.slice(-60).join("\n"),
  };
}

/* ------------------------------- build ---------------------------------- */

export async function buildWeb({ artifacts, timeoutMs = 300_000 } = {}) {
  const logPath = artifacts.path("build.log");
  console.log(`[qa] pnpm build …`);
  const result = await runCommand(findPnpm(), ["build"], {
    cwd: REPO_ROOT,
    timeoutMs,
    logPath,
    label: "pnpm build",
  });
  const indexExists = fs.existsSync(path.join(REPO_ROOT, "apps/web/dist/index.html"));
  const swExists = fs.existsSync(path.join(REPO_ROOT, "apps/web/dist/sw.js"));
  const manifestExists = fs.existsSync(
    path.join(REPO_ROOT, "apps/web/dist/manifest.webmanifest"),
  );
  return {
    ok: result.code === 0 && indexExists,
    code: result.code,
    timedOut: result.timedOut,
    logPath: relFromRepo(logPath),
    dist: {
      index: indexExists,
      sw: swExists,
      manifest: manifestExists,
    },
    tail: result.tail,
  };
}

export function distSummary() {
  const dist = path.join(REPO_ROOT, "apps/web/dist");
  return {
    exists: fs.existsSync(dist),
    index: fs.existsSync(path.join(dist, "index.html")),
    sw: fs.existsSync(path.join(dist, "sw.js")),
    manifest: fs.existsSync(path.join(dist, "manifest.webmanifest")),
    screenshots: fs.existsSync(path.join(dist, "screenshots")),
  };
}

/* ---------------------------- local state -------------------------------- */

export function assertSafeQaStatePath(target = QA_STATE_DIR) {
  const resolved = path.resolve(target);
  const expected = path.join(REPO_ROOT, "apps/worker/.wrangler/qa-state");
  if (resolved !== expected) {
    throw new AppError(`Refusing to remove unexpected QA state path: ${resolved}`);
  }
}

export function resetQaState({ artifacts } = {}) {
  assertSafeQaStatePath();
  fs.rmSync(QA_STATE_DIR, { recursive: true, force: true });
  if (artifacts) {
    artifacts.writeJson("qa-state-reset.json", {
      resetAt: new Date().toISOString(),
      dir: relFromRepo(QA_STATE_DIR),
    });
  }
}

export async function applyMigrations({ artifacts } = {}) {
  const logPath = artifacts ? artifacts.path("migrations.log") : null;
  console.log("[qa] applying D1 migrations to isolated QA state …");
  const result = await runCommand(
    findPnpm(),
    [
      "--filter",
      "@ponica/worker",
      "exec",
      "wrangler",
      "d1",
      "migrations",
      "apply",
      "DB",
      "--local",
      "--persist-to",
      QA_STATE_DIR_REL,
      "--force",
    ],
    {
      cwd: REPO_ROOT,
      timeoutMs: 180_000,
      logPath,
      label: "wrangler d1 migrations apply DB --local --persist-to .wrangler/qa-state --force",
    },
  );
  const combined = result.tail || "";
  const noMigrations = /No migrations to apply/i.test(combined);
  return {
    ok: result.code === 0,
    code: result.code,
    timedOut: result.timedOut,
    noMigrations,
    logPath: logPath ? relFromRepo(logPath) : null,
    tail: combined,
  };
}

/* ------------------------------ server ----------------------------------- */

export class WorkerServer {
  constructor({ port = APP_PORT, artifacts } = {}) {
    this.port = port;
    this.baseUrl = `http://127.0.0.1:${port}`;
    this.artifacts = artifacts;
    this.child = null;
    this.logPath = artifacts ? artifacts.path("wrangler-dev.log") : null;
    this.tail = [];
    this.exit = null;
    this.stopping = false;
    this.startedAt = null;
  }

  _pushLine(line) {
    this.tail.push(line);
    if (this.tail.length > 400) this.tail.shift();
    if (this.logStream) this.logStream.write(`${line}\n`);
    if (process.env.QA_VERBOSE) process.stderr.write(`  │ ${line}\n`);
  }

  async start({ timeoutMs = 150_000 } = {}) {
    const free = await isPortFree(this.port);
    if (!free) {
      throw new AppError(
        `Port ${this.port} is already in use. QA owns ${APP_PORT}; refusing to kill an unknown process.`,
      );
    }
    ensureDir(path.dirname(this.logPath || path.join(REPO_ROOT, "unused.log")));
    this.logStream = this.logPath
      ? fs.createWriteStream(this.logPath, { flags: "w" })
      : null;
    this._pushLine(
      `$ pnpm --filter @ponica/worker exec wrangler dev --local --port ${this.port} --persist-to ${QA_STATE_DIR_REL} --var DEV_MOCK_AI:1 --var PASSWORD_ITERATIONS:${QA_PASSWORD_ITERATIONS}`,
    );

    this.child = spawn(
      findPnpm(),
      [
        "--filter",
        "@ponica/worker",
        "exec",
        "wrangler",
        "dev",
        "--local",
        "--port",
        String(this.port),
        "--persist-to",
        QA_STATE_DIR_REL,
        "--var",
        "DEV_MOCK_AI:1",
        "--var",
        `PASSWORD_ITERATIONS:${QA_PASSWORD_ITERATIONS}`,
        "--log-level",
        "log",
      ],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          DEV_MOCK_AI: "1",
          PASSWORD_ITERATIONS: String(QA_PASSWORD_ITERATIONS),
          CI: "1",
          NO_COLOR: "1",
          FORCE_COLOR: "0",
          WRANGLER_SEND_METRICS: "false",
        },
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    this.startedAt = Date.now();

    const collect = (stream) => {
      let buffer = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk) => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          this._pushLine(buffer.slice(0, index));
          buffer = buffer.slice(index + 1);
        }
      });
      stream.on("end", () => {
        if (buffer) this._pushLine(buffer);
      });
    };
    collect(this.child.stdout);
    collect(this.child.stderr);

    this.exit = new Promise((resolve) => {
      this.child.once("close", (code, signal) => {
        this.exitCode = code;
        this.exitSignal = signal;
        this._pushLine(`[qa] wrangler dev exited code=${code} signal=${signal}`);
        resolve({ code, signal });
      });
      this.child.once("error", (error) => {
        this._pushLine(`[qa] wrangler dev spawn error: ${error.message}`);
        resolve({ code: -1, signal: null, error: error.message });
      });
    });

    const health = await this.waitForHealth({ timeoutMs });
    return health;
  }

  async waitForHealth({ timeoutMs = 150_000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let lastError = "no attempt yet";
    let attempts = 0;
    const exited = this.exit.then(() => "exited");
    while (Date.now() < deadline) {
      attempts += 1;
      const raced = await Promise.race([
        this._fetchHealth().then((value) => (value ? "ok" : null)).catch((error) => {
          lastError = error.message;
          return null;
        }),
        exited,
      ]);
      if (raced === "ok") {
        this._pushLine(`[qa] health OK after ${Date.now() - this.startedAt}ms (${attempts} attempts)`);
        return { ok: true, attempts, elapsedMs: Date.now() - this.startedAt };
      }
      if (raced === "exited") {
        throw new AppError("wrangler dev exited before /api/health became reachable", {
          tail: this.tail.slice(-40).join("\n"),
          logPath: this.logPath,
        });
      }
      if (attempts % 20 === 0) {
        console.log(`[qa] … still waiting for ${this.baseUrl}/api/health (${attempts} attempts, ${lastError})`);
      }
      await sleep(500);
    }
    throw new AppError(`Timed out after ${timeoutMs}ms waiting for /api/health`, {
      tail: this.tail.slice(-40).join("\n"),
      logPath: this.logPath,
    });
  }

  async _fetchHealth() {
    const response = await fetch(`${this.baseUrl}/api/health`, {
      signal: AbortSignal.timeout(2_500),
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return false;
    const body = await response.json().catch(() => null);
    if (!body || body.ok !== true) return false;
    this.healthBody = body;
    return true;
  }

  async stop({ label = "server-stop" } = {}) {
    if (this.stopping) return this.stopEvidence || { stopped: true };
    this.stopping = true;
    const evidence = { sigterm: false, sigkill: false, portFree: false, elapsedMs: 0 };
    const started = Date.now();
    if (!this.child || this.exitCode !== undefined) {
      evidence.portFree = await this._waitPortFree(2_000);
      evidence.alreadyExited = true;
      this.stopping = false;
      this.stopEvidence = evidence;
      return evidence;
    }
    evidence.sigterm = killGroup(this.child, "SIGTERM");
    this._pushLine("[qa] sent SIGTERM to wrangler dev process group");
    const graceful = await Promise.race([this.exit, sleep(10_000).then(() => "timeout")]);
    if (graceful === "timeout") {
      evidence.sigkill = killGroup(this.child, "SIGKILL");
      this._pushLine("[qa] graceful shutdown timed out; sent SIGKILL");
      await Promise.race([this.exit, sleep(4_000)]);
    }
    this.stopEvidence = {
      ...evidence,
      portFree: await this._waitPortFree(6_000),
      elapsedMs: Date.now() - started,
      exitCode: this.exitCode,
    };
    if (this.logStream) await new Promise((resolve) => this.logStream.end(resolve));
    if (!this.stopEvidence.portFree && label) {
      console.warn(`[qa] WARNING: port ${this.port} still not free after stop (${label})`);
    }
    this.stopping = false;
    return this.stopEvidence;
  }

  async _waitPortFree(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await isPortFree(this.port)) return true;
      await sleep(200);
    }
    return false;
  }

  logTail(lines = 40) {
    return this.tail.slice(-lines).join("\n");
  }
}

/* --------------------------- served app probe ---------------------------- */

/**
 * HTTP-level smoke of what wrangler serves: SPA shell, manifest, sw, public API.
 * Used by both audit and e2e as cheap integration evidence before the browser runs.
 */
export async function probeServedApp({ baseUrl = BASE_URL } = {}) {
  const checks = [];
  const add = (name, status, detail, evidence = null) =>
    checks.push({ section: "served-app", name, status, detail, evidence });

  const headersOf = (response) => {
    const entries = {};
    for (const [name, value] of response.headers.entries()) entries[name.toLowerCase()] = value;
    return entries;
  };
  const containsAll = (value, needles) => {
    const haystack = String(value || "").toLowerCase();
    return needles.every((needle) => haystack.includes(String(needle).toLowerCase()));
  };
  /** Assert a set of response-header requirements and keep the served headers as evidence. */
  const addHeaderCheck = (name, headers, requirements, detail) => {
    const missing = requirements.filter(({ header, includes = [] }) =>
      !containsAll(headers[header], includes),
    );
    add(
      name,
      missing.length === 0 ? "PASS" : "FAIL",
      missing.length === 0
        ? detail
        : `${missing.length} header requirement(s) missing: ${missing
            .map(({ header, includes }) => `${header}${includes.length ? ` ∋ ${includes.join(" + ")}` : ""}`)
            .join(", ")}`,
      {
        headers: Object.fromEntries(
          requirements.map(({ header }) => [header, headers[header] ?? null]),
        ),
      },
    );
  };

  const fetchText = async (p, init) => {
    const response = await fetch(`${baseUrl}${p}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
      ...init,
    });
    const text = await response.text();
    return { response, text };
  };

  try {
    const { response, text } = await fetchText("/");
    const isHtml = (response.headers.get("content-type") || "").includes("text/html");
    add(
      "SPA shell served at /",
      response.ok && isHtml && text.includes('id="root"') ? "PASS" : "FAIL",
      `GET / → ${response.status} ${response.headers.get("content-type") || ""}`,
      { hasRoot: text.includes('id="root"'), bytes: text.length },
    );
    add(
      "Served HTML has built JS entry",
      /<script[^>]+src="\/assets\/[^"]+\.js"/.test(text) ? "PASS" : "FAIL",
      "index.html references a hashed /assets/*.js entry",
      { snippet: text.slice(0, 400) },
    );
    // apps/web/public/_headers is served by Cloudflare Workers Static Assets and is
    // honoured by `wrangler dev` locally too (verified against the real served shell).
    addHeaderCheck(
      "Static shell security headers (served)",
      headersOf(response),
      [
        { header: "x-content-type-options", includes: ["nosniff"] },
        { header: "referrer-policy", includes: ["no-referrer"] },
        { header: "x-frame-options", includes: ["DENY"] },
        {
          header: "permissions-policy",
          includes: ["camera=()", "microphone=()", "geolocation=()"],
        },
        {
          header: "content-security-policy",
          includes: [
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
          ],
        },
        {
          header: "strict-transport-security",
          includes: ["max-age=31536000", "includeSubDomains"],
        },
      ],
      "CSP + nosniff + no-referrer + DENY framing + permissions policy + HSTS as declared in apps/web/public/_headers",
    );
  } catch (error) {
    add("SPA shell served at /", "FAIL", `request failed: ${error.message}`);
  }

  try {
    const { response, text } = await fetchText("/manifest.webmanifest");
    let manifest = null;
    try {
      manifest = JSON.parse(text);
    } catch {
      /* handled by status */
    }
    add(
      "Manifest served",
      response.ok && manifest && manifest.name ? "PASS" : "FAIL",
      `GET /manifest.webmanifest → ${response.status}`,
      manifest
        ? {
            name: manifest.name,
            start_url: manifest.start_url,
            display: manifest.display,
            icons: (manifest.icons || []).length,
            screenshots: (manifest.screenshots || []).length,
          }
        : { body: text.slice(0, 200) },
    );
  } catch (error) {
    add("Manifest served", "FAIL", `request failed: ${error.message}`);
  }

  try {
    const { response, text } = await fetchText("/sw.js");
    add(
      "Service worker served at /sw.js",
      response.ok && /workbox|precache|self\.addEventListener/i.test(text) ? "PASS" : "FAIL",
      `GET /sw.js → ${response.status}, ${text.length} bytes`,
    );
  } catch (error) {
    add("Service worker served at /sw.js", "FAIL", `request failed: ${error.message}`);
  }

  try {
    const { response, text } = await fetchText("/api/version");
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* handled */
    }
    add(
      "Public /api/version",
      response.ok && body && typeof body.current === "string" ? "PASS" : "FAIL",
      `GET /api/version → ${response.status} ${text.slice(0, 160)}`,
      body,
    );
    // API JSON hardening is owned by the Worker middleware, not `_headers`.
    addHeaderCheck(
      "API response security headers (served)",
      headersOf(response),
      [
        { header: "x-content-type-options", includes: ["nosniff"] },
        { header: "referrer-policy", includes: ["no-referrer"] },
        { header: "x-frame-options", includes: ["DENY"] },
        { header: "cache-control", includes: ["no-store"] },
        {
          header: "content-security-policy",
          includes: ["default-src 'none'", "frame-ancestors 'none'"],
        },
      ],
      "API JSON: nosniff + no-referrer + DENY framing + Cache-Control: no-store + locked-down CSP",
    );
  } catch (error) {
    add("Public /api/version", "FAIL", `request failed: ${error.message}`);
  }

  try {
    const { response, text } = await fetchText("/api/auth/session");
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* handled */
    }
    add(
      "Public /api/auth/session",
      response.ok && body && "authenticated" in body ? "PASS" : "FAIL",
      `GET /api/auth/session → ${response.status} ${text.slice(0, 160)}`,
      body,
    );
  } catch (error) {
    add("Public /api/auth/session", "FAIL", `request failed: ${error.message}`);
  }

  return checks;
}
