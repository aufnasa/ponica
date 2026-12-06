import {
  CUSTOM_CROP_TONE,
  createCropSchema,
  updateCropSchema,
  type Crop,
  type CropResponse,
  type CropsResponse,
} from "@ponica/shared";
import { and, eq, or } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/context.js";
import { toCrop } from "../db/mappers.js";
import { findCrop, loadCrops } from "../db/queries.js";
import { crops, hydroSystems, batches, type NewCropRow } from "../db/schema.js";
import { ensurePresetsSeeded } from "../db/seeding.js";
import type { AppEnv } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { nowOf, readBody, requireUser } from "../lib/http.js";

export const cropRoutes = new Hono<AppEnv>();

/** Look up a crop row by id regardless of owner (used to distinguish preset/other). */
async function findAnyCrop(db: ReturnType<typeof getDb>, cropId: string) {
  const rows = await db.select().from(crops).where(eq(crops.id, cropId)).limit(1);
  return rows[0] ?? null;
}

async function cropOrThrow(db: ReturnType<typeof getDb>, userId: string, cropId: string): Promise<Crop> {
  const row = await findAnyCrop(db, cropId);
  if (!row) throw new ApiError("NOT_FOUND", "Crop not found.", 404);
  if (row.isPreset) throw new ApiError("FORBIDDEN", "Built-in crop presets cannot be changed.", 403);
  if (row.userId !== userId) throw new ApiError("NOT_FOUND", "Crop not found.", 404);
  return toCrop(row);
}

cropRoutes.get("/", async (c) => {
  const now = nowOf(c);
  const user = requireUser(c);
  const db = getDb(c.env.DB);
  await ensurePresetsSeeded(db, now);
  const body: CropsResponse = { crops: await loadCrops(db, user.id) };
  return c.json(body);
});

cropRoutes.post("/", async (c) => {
  const now = nowOf(c);
  const user = requireUser(c);
  const input = await readBody(c, createCropSchema);
  const db = getDb(c.env.DB);
  const id = crypto.randomUUID();
  const row: NewCropRow = {
    id,
    userId: user.id,
    nameEn: input.nameEn,
    nameMs: input.nameMs,
    isPreset: false,
    germinationDays: input.germinationDays,
    seedlingDays: input.seedlingDays,
    vegetativeDays: input.vegetativeDays,
    abIntervalDays: input.abIntervalDays,
    notesEn: input.notesEn ?? null,
    notesMs: input.notesMs ?? null,
    tone: input.tone ?? CUSTOM_CROP_TONE,
    createdAt: now,
  };
  await db.insert(crops).values(row);
  const created = await findCrop(db, user.id, id);
  if (!created) throw new ApiError("INTERNAL", "Crop could not be created.", 500);
  const body: CropResponse = { crop: toCrop(created) };
  return c.json(body);
});

cropRoutes.patch("/:id", async (c) => {
  const user = requireUser(c);
  const cropId = c.req.param("id");
  const input = await readBody(c, updateCropSchema);
  const db = getDb(c.env.DB);
  const row = await findAnyCrop(db, cropId);
  if (!row || row.userId !== user.id || row.isPreset) {
    if (row?.isPreset) throw new ApiError("FORBIDDEN", "Built-in crop presets cannot be changed.", 403);
    throw new ApiError("NOT_FOUND", "Crop not found.", 404);
  }

  const merged = {
    nameEn: input.nameEn ?? row.nameEn,
    nameMs: input.nameMs ?? row.nameMs,
    germinationDays: input.germinationDays ?? row.germinationDays,
    seedlingDays: input.seedlingDays ?? row.seedlingDays,
    vegetativeDays: input.vegetativeDays ?? row.vegetativeDays,
    abIntervalDays: input.abIntervalDays ?? row.abIntervalDays,
    notesEn: input.notesEn === undefined ? row.notesEn : input.notesEn,
    notesMs: input.notesMs === undefined ? row.notesMs : input.notesMs,
    tone: input.tone ?? row.tone,
  };
  const totalDays = merged.germinationDays + merged.seedlingDays + merged.vegetativeDays;
  if (totalDays > 365) {
    throw new ApiError("INVALID_INPUT", "Total grow days must be 365 or fewer.", 400);
  }
  await db.update(crops).set(merged).where(eq(crops.id, cropId));
  const body: CropResponse = { crop: toCrop({ ...row, ...merged }) };
  return c.json(body);
});

cropRoutes.delete("/:id", async (c) => {
  const user = requireUser(c);
  const cropId = c.req.param("id");
  const db = getDb(c.env.DB);
  const row = await findAnyCrop(db, cropId);
  if (!row) throw new ApiError("NOT_FOUND", "Crop not found.", 404);
  if (row.isPreset) throw new ApiError("FORBIDDEN", "Built-in crop presets cannot be deleted.", 403);
  if (row.userId !== user.id) throw new ApiError("NOT_FOUND", "Crop not found.", 404);

  const referenced = await db
    .select({ id: batches.id, systemId: batches.systemId, stage: batches.stage })
    .from(batches)
    .where(
      and(
        eq(batches.userId, user.id),
        or(eq(batches.cropId, cropId), eq(batches.nextCropId, cropId)),
      ),
    )
    .limit(1);
  const batch = referenced[0];
  if (batch) {
    const systemRows = await db
      .select({ name: hydroSystems.name })
      .from(hydroSystems)
      .where(eq(hydroSystems.id, batch.systemId))
      .limit(1);
    const systemName = systemRows[0]?.name ?? "a system";
    throw new ApiError(
      "INVALID_INPUT",
      `Crop is still used by batch ${batch.id} in ${systemName}.`,
      409,
    );
  }
  await db.delete(crops).where(eq(crops.id, cropId));
  return c.body(null, 204);
});
