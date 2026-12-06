#!/usr/bin/env node
/**
 * Preset the Cloudflare Workers Builds CI settings for Ponica.
 *
 * Workers Builds stores its CI settings (build/deploy command, root directory) in Cloudflare,
 * not in the repository — neither wrangler.jsonc nor package.json can preset them. This script
 * is the "preset" path: it looks up the Worker tag and PATCHes the production build settings
 * through the Builds API, so the dashboard matches the repo's documented commands.
 *
 * Usage (from the repo root):
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... pnpm setup:builds
 *
 * Token requirements (user-owned token, NOT account-owned — the Builds API rejects those):
 *   - Account → Workers Builds Configuration → Edit
 *   - Account → Workers Scripts → Read
 *
 * Optional env:
 *   WORKER_NAME  Worker name to configure (default: "ponica")
 *
 * The Worker must already be connected to the Git repository (Settings → Build → Connect);
 * this only updates its settings. Then push a commit or hit "Retry deployment".
 */

const API_BASE = "https://api.cloudflare.com/client/v4";

const token = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const workerName = process.env.WORKER_NAME ?? "ponica";

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exitCode = 1;
}

if (!token || !accountId) {
  fail(
    "Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID first, e.g.\n" +
      "  CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... pnpm setup:builds\n\n" +
      "Create a user-owned API token with:\n" +
      "  Account → Workers Builds Configuration → Edit\n" +
      "  Account → Workers Scripts → Read",
  );
  process.exit();
}

async function cf(path, init = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || !payload?.success) {
    const detail = payload?.errors?.map((error) => `${error.code}: ${error.message}`).join("; ");
    throw new Error(
      `Cloudflare API ${response.status} ${init.method ?? "GET"} ${path}` +
        (detail ? ` — ${detail}` : ""),
    );
  }
  return payload.result;
}

try {
  console.log(`→ Looking up Worker "${workerName}"…`);
  const scripts = await cf(`/accounts/${accountId}/workers/scripts`);
  const worker = Array.isArray(scripts)
    ? scripts.find((script) => script.id === workerName || script.name === workerName)
    : null;
  if (!worker?.tag) {
    throw new Error(
      `Worker "${workerName}" not found in account ${accountId}. ` +
        "Pass WORKER_NAME=<name> or deploy the Worker once first.",
    );
  }
  console.log(`  found Worker tag ${worker.tag}`);

  console.log("→ Presetting production build settings…");
  await cf(`/accounts/${accountId}/builds/workers/${worker.tag}`, {
    method: "PATCH",
    body: JSON.stringify({
      production_settings: {
        build_command: "pnpm build",
        deploy_command: "pnpm run deploy:ci",
        root_directory: "/",
      },
    }),
  });

  console.log(
    [
      "",
      "✔ Workers Builds settings updated:",
      "  Production branch   main (unchanged)",
      "  Build command       pnpm build",
      "  Deploy command      pnpm run deploy:ci",
      "  Root directory      /",
      "",
      "Next:",
      "  1. Check Settings → Build in the Cloudflare dashboard (values should match).",
      "  2. Make sure apps/worker/wrangler.jsonc has real D1/KV ids (not 00000000…).",
      "  3. Push a commit or select Retry deployment.",
      "",
      "Preview builds (non-main branches) keep their own Preview command; configure it",
      "separately if you enable Previews.",
    ].join("\n"),
  );
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
