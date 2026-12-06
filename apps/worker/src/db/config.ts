import { DEFAULT_USER_SETTINGS, type Locale, type ThemePreference, type UserSettings } from "@ponica/shared";
import { count, eq } from "drizzle-orm";
import type { Db } from "./context.js";
import { appConfig, userSettings, users } from "./schema.js";

export const SIGNUPS_OPEN_KEY = "signups_open";

/** Instance-wide sign-ups flag. Defaults to open before the first account exists. */
export async function getSignupsOpen(db: Db): Promise<boolean> {
  const rows = await db
    .select({ value: appConfig.value })
    .from(appConfig)
    .where(eq(appConfig.key, SIGNUPS_OPEN_KEY))
    .limit(1);
  const stored = rows[0]?.value;
  if (stored === undefined) return true;
  return stored === "1";
}

export async function setSignupsOpen(db: Db, open: boolean, now: number): Promise<void> {
  await db
    .insert(appConfig)
    .values({ key: SIGNUPS_OPEN_KEY, value: open ? "1" : "0", updatedAt: now })
    .onConflictDoUpdate({
      target: appConfig.key,
      set: { value: open ? "1" : "0", updatedAt: now },
    });
}

export async function countUsers(db: Db): Promise<number> {
  const rows = await db.select({ value: count() }).from(users);
  return Number(rows[0]?.value ?? 0);
}

/**
 * Caller's settings. Missing rows (e.g. data imported before settings existed) fall back
 * to the shared defaults; `signupsOpen` always reflects the instance flag.
 */
export async function loadUserSettings(db: Db, userId: string): Promise<UserSettings> {
  const [row, signupsOpen] = await Promise.all([
    db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1),
    getSignupsOpen(db),
  ]);
  const stored = row[0];
  if (!stored) return { ...DEFAULT_USER_SETTINGS, signupsOpen };
  return {
    language: stored.language as Locale,
    theme: stored.theme as ThemePreference,
    signupsOpen,
    pushGerminate: stored.pushGerminate,
    pushAb: stored.pushAb,
    pushHarvest: stored.pushHarvest,
  };
}

export async function insertDefaultSettings(
  db: Db,
  userId: string,
  language: Locale,
  now: number,
): Promise<void> {
  await db
    .insert(userSettings)
    .values({
      userId,
      language,
      theme: DEFAULT_USER_SETTINGS.theme,
      pushGerminate: DEFAULT_USER_SETTINGS.pushGerminate,
      pushAb: DEFAULT_USER_SETTINGS.pushAb,
      pushHarvest: DEFAULT_USER_SETTINGS.pushHarvest,
      updatedAt: now,
    })
    .onConflictDoNothing();
}
