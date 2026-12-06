/**
 * Chrome launcher for the QA harness.
 *
 * Uses `puppeteer-core` plus a locally installed Chrome; never downloads a browser.
 *
 * Why a manual spawn instead of `puppeteer.launch`: on this Apple Silicon machine the
 * universal Chrome app was being started as its x64 slice under Rosetta (slow, and the
 * WS endpoint sometimes took >60 s to appear under parallel-agent load). We spawn Chrome
 * ourselves with `/usr/bin/arch -arm64` on Darwin/arm64 when the binary is universal,
 * parse the `DevTools listening on ws://…` line and `puppeteer.connect` to it. If that
 * path fails for any reason we fall back to plain `puppeteer.launch` with a long timeout.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import puppeteer from "puppeteer-core";

const CANDIDATE_PATHS = [
  process.env.CHROME_PATH,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
];

const CANDIDATE_COMMANDS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"];

export function findChrome() {
  for (const candidate of CANDIDATE_PATHS) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    } catch {
      /* keep looking */
    }
  }
  for (const command of CANDIDATE_COMMANDS) {
    try {
      const result = spawnSync("which", [command], { encoding: "utf8" });
      const found = (result.stdout || "").trim();
      if (result.status === 0 && found && fs.existsSync(found)) return found;
    } catch {
      /* keep looking */
    }
  }
  throw new Error(
    "Ponica QA: no Chrome/Chromium executable found. Set CHROME_PATH to a local Chrome binary. " +
      "The harness never downloads a browser.",
  );
}

const BASE_ARGS = [
  "--headless=new",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-default-apps",
  "--disable-extensions",
  "--disable-sync",
  "--disable-breakpad",
  "--disable-domain-reliability",
  "--noerrdialogs",
  "--mute-audio",
  "--force-color-profile=srgb",
  "--disable-search-engine-choice-screen",
  "--disable-features=Translate,AcceptCHFrame,MediaRouter,OptimizationHints,WebUIReloadButton",
];

function supportsArm64(executablePath) {
  if (process.platform !== "darwin" || process.arch !== "arm64") return false;
  try {
    const archs = execFileSync("lipo", ["-archs", executablePath], { encoding: "utf8" });
    return /arm64/.test(archs);
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function killGroup(child, signal) {
  if (!child || child.pid === undefined) return false;
  try {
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

function cleanupProfileDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

/**
 * Spawn Chrome directly, wait for its DevTools endpoint and connect puppeteer to it.
 * @returns {Promise<import('puppeteer-core').Browser>}
 */
async function launchDirect(executablePath, { timeoutMs = 120_000 } = {}) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ponica-qa-chrome-"));
  const useArchWrapper = supportsArm64(executablePath);
  const command = useArchWrapper ? "/usr/bin/arch" : executablePath;
  const args = [
    ...(useArchWrapper ? ["-arm64", executablePath] : []),
    ...BASE_ARGS,
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "about:blank",
  ];

  const child = spawn(command, args, {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let wsEndpoint = null;
  let spawnError = null;
  let exited = false;
  const output = [];
  const collect = (stream) => {
    stream.setEncoding("utf8");
    let buffer = "";
    stream.on("data", (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        output.push(line);
        if (output.length > 200) output.shift();
        if (!wsEndpoint) {
          const match = /DevTools listening on (ws:\/\/\S+)/.exec(line);
          if (match) wsEndpoint = match[1];
        }
      }
    });
  };
  collect(child.stdout);
  collect(child.stderr);
  child.once("exit", () => {
    exited = true;
  });
  child.once("error", (error) => {
    spawnError = error;
  });

  const deadline = Date.now() + timeoutMs;
  try {
    while (!wsEndpoint) {
      if (spawnError) throw new Error(`Chrome spawn error: ${spawnError.message}`);
      if (exited) {
        throw new Error(
          `Chrome exited before opening DevTools (${useArchWrapper ? "arm64 wrapper" : "direct"}); output: ${output.slice(-8).join(" | ")}`,
        );
      }
      if (Date.now() > deadline) {
        throw new Error(
          `Timed out after ${timeoutMs}ms waiting for Chrome DevTools endpoint; output: ${output.slice(-8).join(" | ")}`,
        );
      }
      await sleep(100);
    }
    const browser = await puppeteer.connect({
      browserWSEndpoint: wsEndpoint,
      defaultViewport: null,
      protocolTimeout: 240_000,
    });
    browser.__qaExecutablePath = executablePath;
    browser.__qaLaunchMode = useArchWrapper ? "direct-spawn/arch-arm64" : "direct-spawn";
    browser.__qaUserDataDir = userDataDir;
    browser.__qaChild = child;
    const originalClose = browser.close.bind(browser);
    browser.close = async () => {
      try {
        await originalClose();
      } catch {
        /* Chrome may already be gone */
      }
      killGroup(child, "SIGTERM");
      for (let attempt = 0; attempt < 30 && !exited; attempt += 1) await sleep(100);
      if (!exited) killGroup(child, "SIGKILL");
      await sleep(100);
      cleanupProfileDir(userDataDir);
    };
    browser.on("disconnected", () => {
      killGroup(child, "SIGTERM");
      cleanupProfileDir(userDataDir);
    });
    return browser;
  } catch (error) {
    killGroup(child, "SIGTERM");
    await sleep(300);
    killGroup(child, "SIGKILL");
    cleanupProfileDir(userDataDir);
    throw error;
  }
}

/** Module-level launch evidence for the QA report. */
const launchInfoState = { method: null, executablePath: null, fallbackReason: null };

export function getLaunchInfo() {
  return { ...launchInfoState };
}

export async function launchBrowser() {
  const executablePath = findChrome();
  try {
    const browser = await launchDirect(executablePath, { timeoutMs: 120_000 });
    launchInfoState.method = browser.__qaLaunchMode;
    launchInfoState.executablePath = executablePath;
    return browser;
  } catch (error) {
    launchInfoState.fallbackReason = error.message;
    console.warn(`[qa] direct Chrome spawn failed (${error.message}); retrying via puppeteer.launch`);
  }
  // Fallback: standard puppeteer launch with a generous timeout.
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    defaultViewport: null,
    timeout: 240_000,
    protocolTimeout: 240_000,
    args: BASE_ARGS.filter((arg) => arg !== "--headless=new"),
  });
  browser.__qaExecutablePath = executablePath;
  browser.__qaLaunchMode = "puppeteer.launch/fallback";
  launchInfoState.method = "puppeteer.launch/fallback";
  launchInfoState.executablePath = executablePath;
  return browser;
}

export async function browserVersion(browser) {
  try {
    return await browser.version();
  } catch {
    return "unknown";
  }
}

const PAGE_VIEWPORT_OPTS = {};

/**
 * Create a page sized like a phone/tablet/desktop. `hasTouch` drives Chrome's touch
 * emulation, which (verified in this Chrome build) makes `(pointer: coarse)` and
 * `(hover: none)` match — that is what the mobile-native computed checks rely on.
 */
export async function applyViewport(page, viewport) {
  await page.setViewport({
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: viewport.mobile ? 2 : 1,
    isMobile: viewport.mobile,
    hasTouch: viewport.mobile,
    ...PAGE_VIEWPORT_OPTS,
  });
}

/** Emulate a colour-scheme preference for the "system" theme path. */
export async function emulateColorScheme(page, scheme) {
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
}

export async function reduceMotion(page, enabled = true) {
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: enabled ? "reduce" : "no-preference" }]);
}
