import { DEFAULT_USER_SETTINGS, type Locale, type ThemePreference, type UserSettings } from "@ponica/shared";
import { count, eq } from "drizzle-orm";
import type { Db } from "./context.js";
import { userSettings, users } from "./schema.js";

/**
 * Account count. Sign-up is only allowed while this is 0 (first-run owner account);
 * after that the owner provisions household members through `POST /api/users`.
 */
export async function countUsers(db: Db): Promise<number> {
  const rows = await db.select({ value: count() }).from(users);
  return Number(rows[0]?.value ?? 0);
}

/**
 * Caller's account settings. Missing rows (e.g. data imported before settings existed)
 * fall back to the shared defaults. `signupsOpen` no longer exists in the contract.
 */
export async function loadUserSettings(db: Db, userId: string): Promise<UserSettings> {
  const rows = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  const stored = rows[0];
  if (!stored) return { ...DEFAULT_USER_SETTINGS };
  return {
    language: stored.language as Locale,
    theme: stored.theme as ThemePreference,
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
