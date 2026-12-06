import { CROP_PRESETS } from "@ponica/shared";
import { eq } from "drizzle-orm";
import type { Db } from "./context.js";
import { crops } from "./schema.js";

/**
 * Lazy, idempotent preset seeding (implementation-notes D11): the six built-in crops in
 * technical spec §6.3 live only in `@ponica/shared`, never duplicated in SQL.
 *
 * - One SELECT per isolate decides whether the work is needed.
 * - The INSERT OR IGNORE path makes the seed safe when two isolates race.
 * - The in-isolate flag keeps the hot path to zero queries.
 */
let presetsSeeded = false;

export async function ensurePresetsSeeded(db: Db, now: number): Promise<void> {
  if (presetsSeeded) return;
  const existing = await db
    .select({ id: crops.id })
    .from(crops)
    .where(eq(crops.isPreset, true))
    .limit(1);
  if (existing.length === 0) {
    for (const preset of CROP_PRESETS) {
      await db
        .insert(crops)
        .values({
          id: preset.id,
          userId: null,
          nameEn: preset.nameEn,
          nameMs: preset.nameMs,
          isPreset: true,
          germinationDays: preset.germinationDays,
          seedlingDays: preset.seedlingDays,
          vegetativeDays: preset.vegetativeDays,
          abIntervalDays: preset.abIntervalDays,
          notesEn: preset.notesEn,
          notesMs: preset.notesMs,
          tone: preset.tone,
          createdAt: now,
        })
        .onConflictDoNothing();
    }
  }
  presetsSeeded = true;
}

/** Test hook: reset the isolate-level seed flag. */
export function resetPresetSeedCacheForTests(): void {
  presetsSeeded = false;
}
