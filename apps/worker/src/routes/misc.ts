import {
  deleteAccountSchema,
  updateSettingsSchema,
  type SettingsResponse,
  type VersionResponse,
} from "@ponica/shared";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { loadUserSettings } from "../db/config.js";
import { getDb } from "../db/context.js";
import {
  countHouseholdMembers,
  deleteAccountCascade,
  deleteAccountScopedRows,
} from "../db/queries.js";
import { auditEvents, userSettings } from "../db/schema.js";
import type { AppEnv } from "../env.js";
import { clientIp, nowOf, readBody, requireUser } from "../lib/http.js";
import { clearSessionCookie } from "../lib/http.js";
import { auditEvent } from "../lib/audit.js";
import { accountDeletionPlan } from "../services/household.js";
import { getVersionResponse } from "../services/updater.js";

export function registerMiscRoutes(app: Hono<AppEnv>): void {
  app.get("/api/health", (c) =>
    c.json({ ok: true, version: c.env.APP_VERSION ?? "0.0.0" }),
  );

  // Public update check (api-contract "Settings, version, account").
  app.get("/api/version", async (c) => {
    const body: VersionResponse = await getVersionResponse({
      kv: c.env.KV,
      fetcher: fetch,
      repo: c.env.UPSTREAM_REPO,
      appVersion: c.env.APP_VERSION,
      now: nowOf(c),
    });
    return c.json(body);
  });

  // Account-scoped preferences (not shared household data).
  app.get("/api/settings", async (c) => {
    const user = requireUser(c);
    const db = getDb(c.env.DB);
    const body: SettingsResponse = { settings: await loadUserSettings(db, user.id) };
    return c.json(body);
  });

  app.patch("/api/settings", async (c) => {
    const now = nowOf(c);
    const user = requireUser(c);
    const db = getDb(c.env.DB);
    const input = await readBody(c, updateSettingsSchema);

    const current = await loadUserSettings(db, user.id);
    const merged = {
      language: input.language ?? current.language,
      theme: input.theme ?? current.theme,
      pushGerminate: input.pushGerminate ?? current.pushGerminate,
      pushAb: input.pushAb ?? current.pushAb,
      pushHarvest: input.pushHarvest ?? current.pushHarvest,
    };
    await db
      .insert(userSettings)
      .values({ userId: user.id, ...merged, updatedAt: now })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: { ...merged, updatedAt: now },
      });
    const body: SettingsResponse = { settings: await loadUserSettings(db, user.id) };
    return c.json(body);
  });

  /**
   * `DELETE /api/account` (api-contract "Users"):
   * - member: removes only their membership/account rows; the household garden stays;
   * - owner with members: 409 INVALID_INPUT, members must be removed first;
   * - sole owner: full household cascade (data + account + push subscriptions).
   * R2 photo objects are purged by the cascade in bounded batches.
   */
  app.delete("/api/account", async (c) => {
    const now = nowOf(c);
    const user = requireUser(c);
    await readBody(c, deleteAccountSchema);
    const db = getDb(c.env.DB);

    const memberCount = user.isOwner ? await countHouseholdMembers(db, user.id) : 0;
    const plan = accountDeletionPlan(user.isOwner, memberCount);
    if (plan === "cascade-household") {
      await deleteAccountCascade(db, user.id, c.env.PHOTOS);
    } else {
      await deleteAccountScopedRows(db, user.id);
    }
    // Account-scoped audit rows do not outlive the account; the deletion itself is
    // recorded so an operator can still see that the account was removed.
    await db.delete(auditEvents).where(eq(auditEvents.userId, user.id));
    await auditEvent(
      db,
      { event: "account.deleted", userId: user.id, detail: plan, ip: clientIp(c) },
      now,
    );
    clearSessionCookie(c);
    return c.body(null, 204);
  });
}
