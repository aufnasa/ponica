import {
  deleteAccountSchema,
  updateSettingsSchema,
  type SettingsResponse,
  type VersionResponse,
} from "@ponica/shared";
import type { Hono } from "hono";
import { countUsers, loadUserSettings, setSignupsOpen } from "../db/config.js";
import { getDb } from "../db/context.js";
import { deleteAccountCascade } from "../db/queries.js";
import { userSettings } from "../db/schema.js";
import type { AppEnv } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { clearSessionCookie, nowOf, readBody, requireUser } from "../lib/http.js";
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

    if (input.signupsOpen !== undefined && !user.isOwner) {
      throw new ApiError("FORBIDDEN", "Only the instance owner can change sign-ups.", 403);
    }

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
    if (input.signupsOpen !== undefined) {
      await setSignupsOpen(db, input.signupsOpen, now);
    }
    const body: SettingsResponse = { settings: await loadUserSettings(db, user.id) };
    return c.json(body);
  });

  // Sole-owner instance: removing the account removes its whole data tree, then clears
  // the session cookie. R2 photos are left orphaned, as documented in api-contract.
  app.delete("/api/account", async (c) => {
    const user = requireUser(c);
    await readBody(c, deleteAccountSchema);
    const db = getDb(c.env.DB);
    await deleteAccountCascade(db, user.id);
    // A sole-owner instance that removes its last account becomes freshly deployable
    // again: sign-ups reopen so the owner can set the instance up once more.
    if ((await countUsers(db)) === 0) {
      await setSignupsOpen(db, true, nowOf(c));
    }
    clearSessionCookie(c);
    return c.body(null, 204);
  });
}
