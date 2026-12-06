#!/usr/bin/env node
/**
 * Shared deploy command for `pnpm deploy`, `pnpm run deploy:ci` (Workers Builds) and the GitHub
 * Actions workflow.
 *
 * The committed wrangler.jsonc intentionally carries NO account-specific D1/KV/R2 ids: Wrangler's
 * automatic resource provisioning (wrangler ≥ 4.45) creates and links them on the first deploy.
 * That makes a fresh Git deploy behave like the "Deploy to Cloudflare" button.
 *
 * Order for an existing installation: apply migrations first, then deploy the new code.
 * First-ever deploy: the remote migration cannot resolve a database that does not exist yet, so it
 * falls back to one `wrangler deploy` (which provisions D1/KV/R2), then applies migrations. If the
 * config carries explicit ids (existing/manual resources), a migration failure is a real failure and
 * this script never deploys first.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const WRANGLER_CONFIG = join(repoRoot, "apps/worker/wrangler.jsonc");
const PNPM = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function wrangler(args) {
  console.log(`\n$ wrangler ${args.join(" ")}`);
  const result = spawnSync(
    PNPM,
    ["--filter", "@ponica/worker", "exec", "wrangler", ...args],
    { cwd: repoRoot, encoding: "utf8" },
  );
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  return { status: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function hasExplicitIds() {
  try {
    const config = readFileSync(WRANGLER_CONFIG, "utf8");
    const d1 = /"database_id"\s*:\s*"[0-9a-f-]{16,}"/i.test(config);
    const kv = /"kv_namespaces"[\s\S]*?"id"\s*:\s*"[0-9a-f-]{16,}"/i.test(config);
    return d1 || kv;
  } catch {
    return false;
  }
}

const migrate = () => wrangler(["d1", "migrations", "apply", "DB", "--remote"]);

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

console.log("Ponica deploy: remote D1 migrations, then `wrangler deploy`.\n");

const migration = migrate();
if (migration.status === 0) {
  const deploy = wrangler(["deploy"]);
  if (deploy.status !== 0) fail("wrangler deploy failed — see the log above.");
  console.log("\n✔ Migrations applied and Worker deployed.");
  process.exit(0);
}

if (hasExplicitIds()) {
  fail(
    "Remote migrations failed while apps/worker/wrangler.jsonc carries explicit D1/KV ids.\n" +
      "Fix the database/ids (or the migration) and run the deploy again; nothing was deployed.",
  );
}

// No ids in the config: this is a fresh install using Wrangler automatic provisioning. The first
// deploy creates and links D1/KV/R2; then the remote migrations can run against the new database.
console.log(
  "\nNo account-specific resource ids in wrangler.jsonc — attempting first deploy to auto-provision D1/KV/R2…",
);
const provision = wrangler(["deploy"]);
if (provision.status !== 0) {
  fail(
    "First deploy (resource provisioning) failed.\n" +
      "If the error is a Cloudflare permission error (e.g. D1/KV/R2 create denied), the Workers Builds\n" +
      "build token may not allow provisioning yet. Options:\n" +
      "  • create the resources once and put their ids in apps/worker/wrangler.jsonc (README → manual setup), or\n" +
      "  • add a custom API token with D1/KV/R2 edit in Settings → Build → API token.\n" +
      "Nothing further was attempted.",
  );
}

const retry = migrate();
if (retry.status !== 0) {
  fail(
    "Resources were provisioned, but the remote D1 migrations still failed. Check the migration log above.",
  );
}

console.log(
  "\n✔ First deploy provisioned D1/KV/R2, migrations applied and the Worker is live.\n" +
    "Future deploys run migrations first, then deploy.",
);
