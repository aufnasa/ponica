import {
  DAY_MS,
  abTopUpSchema,
  advanceStageSchema,
  cancelBatchSchema,
  computeBatchDates,
  createBatchSchema,
  nextAbDueAfterTopUp,
  nextStage,
  noteSchema,
  startNurserySchema,
  startOfMytDay,
  taskStateFor,
  updateBatchSchema,
  type BatchMutationResponse,
  type BatchResponse,
  type BatchView,
  type BatchesResponse,
  type LogResponse,
  type LogsResponse,
  type StartNurseryResponse,
  type Stage,
} from "@ponica/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/context.js";
import { toLogView } from "../db/mappers.js";
import {
  advanceBatchStageIfCurrent,
  cancelBatchIfActive,
  deleteBatchLog,
  findCrop,
  findLog,
  insertBatchGuarded,
  insertLogIfAbsent,
  isUniqueConstraintError,
  loadBatchRow,
  loadBatchView,
  loadBatchViews,
  loadLogViews,
  loadSystemRow,
  usedSlots,
} from "../db/queries.js";
import {
  batches,
  type CropRow,
  type HydroSystemRow,
  type NewBatchRow,
} from "../db/schema.js";
import { ensurePresetsSeeded } from "../db/seeding.js";
import type { AppEnv } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { nowOf, parseInput, readBody, readJson, requireDataUserId } from "../lib/http.js";
import { optionalClientId } from "../lib/validation.js";

type Db = ReturnType<typeof getDb>;

export const batchRoutes = new Hono<AppEnv>();

const MAX_START_PAST_DAYS = 365;
const STATUS_FILTERS = ["active", "ready", "completed", "all"] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

function normaliseStartedAt(now: number, startedAt: number | undefined): number {
  const today = startOfMytDay(now);
  if (startedAt === undefined) return today;
  const day = startOfMytDay(startedAt);
  if (day > today) {
    throw new ApiError("INVALID_INPUT", "The start date cannot be in the future.", 400);
  }
  if (day < today - MAX_START_PAST_DAYS * DAY_MS) {
    throw new ApiError("INVALID_INPUT", "The start date can be at most 365 days ago.", 400);
  }
  return day;
}

async function systemFor(db: Db, userId: string, systemId: string): Promise<HydroSystemRow> {
  const system = await loadSystemRow(db, userId, systemId);
  if (!system) throw new ApiError("NOT_FOUND", "System not found.", 404);
  return system;
}

async function cropFor(db: Db, userId: string, cropId: string): Promise<CropRow> {
  const crop = await findCrop(db, userId, cropId);
  if (!crop) throw new ApiError("NOT_FOUND", "Crop not found.", 404);
  return crop;
}

/** The documented 409 for a slot-occupancy race (same message as the pre-check). */
function slotsExceededError(system: HydroSystemRow, occupied: number): ApiError {
  const free = Math.max(0, system.totalSlots - occupied);
  return new ApiError(
    "SLOTS_EXCEEDED",
    `Only ${free} of ${system.totalSlots} slots are free in this system.`,
    409,
  );
}

async function ensureCapacity(
  db: Db,
  system: HydroSystemRow,
  slotsNeeded: number,
  excludeBatchId?: string,
): Promise<void> {
  const occupied = await usedSlots(db, system.id, excludeBatchId);
  if (slotsNeeded > system.totalSlots - occupied) {
    throw slotsExceededError(system, occupied);
  }
}

/**
 * Translate a rejected guarded nursery insert into the documented 409: the parent may have
 * been cancelled, a child may have appeared, or the system may have filled up meanwhile.
 */
async function throwNurseryConflict(
  db: Db,
  userId: string,
  parentId: string,
  system: HydroSystemRow,
): Promise<never> {
  const freshParent = await loadBatchRow(db, userId, parentId);
  if (!freshParent || freshParent.status !== "active") {
    throw new ApiError("INVALID_INPUT", "Only active batches can start a nursery batch.", 409);
  }
  const child = await db
    .select({ id: batches.id })
    .from(batches)
    .where(eq(batches.parentBatchId, parentId))
    .limit(1);
  if (child.length > 0) {
    throw new ApiError("INVALID_INPUT", "This batch already has a nursery batch.", 409);
  }
  throw slotsExceededError(system, await usedSlots(db, system.id, parentId));
}

async function batchOrThrow(db: Db, userId: string, batchId: string) {
  const batch = await loadBatchRow(db, userId, batchId);
  if (!batch) throw new ApiError("NOT_FOUND", "Batch not found.", 404);
  return batch;
}

async function viewOrThrow(db: Db, userId: string, batchId: string): Promise<BatchView> {
  const view = await loadBatchView(db, userId, batchId);
  if (!view) throw new ApiError("NOT_FOUND", "Batch not found.", 404);
  return view;
}

/**
 * Offline queue replay: when the client sends the same `clientId` again, return the stored
 * log + the current batch state instead of re-applying the mutation.
 */
async function replayMutation(
  db: Db,
  userId: string,
  batchId: string,
  clientId: string | undefined,
): Promise<BatchMutationResponse | null> {
  if (!clientId) return null;
  const existing = await findLog(db, userId, clientId);
  if (!existing) return null;
  if (existing.batchId !== batchId) {
    throw new ApiError("INVALID_INPUT", "This clientId belongs to another batch.", 409);
  }
  return { batch: await viewOrThrow(db, userId, batchId), log: toLogView(existing) };
}

batchRoutes.get("/", async (c) => {
  const now = nowOf(c);
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const raw = c.req.query("status") ?? "all";
  if (!(STATUS_FILTERS as readonly string[]).includes(raw)) {
    throw new ApiError("INVALID_INPUT", "status must be active, ready, completed or all.", 400);
  }
  const filter = raw as StatusFilter;
  let views: BatchView[];
  if (filter === "active") {
    views = await loadBatchViews(db, dataUserId, ["active"]);
  } else if (filter === "completed") {
    views = await loadBatchViews(db, dataUserId, ["completed"]);
  } else if (filter === "ready") {
    const all = await loadBatchViews(db, dataUserId);
    views = all.filter(
      (batch) =>
        batch.status === "active" &&
        (batch.stage === "ready_to_harvest" || taskStateFor(batch.expectedHarvestAt, now) !== "ok"),
    );
  } else {
    views = await loadBatchViews(db, dataUserId);
  }
  const body: BatchesResponse = { batches: views };
  return c.json(body);
});

batchRoutes.post("/", async (c) => {
  const now = nowOf(c);
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  await ensurePresetsSeeded(db, now);
  const rawBody = await readJson(c);
  const input = parseInput(createBatchSchema, rawBody);

  // The offline queue replays a queued "create batch" with its client-generated UUID.
  // Using it as the batch id makes the replay a no-op that returns the stored batch.
  const replayId = optionalClientId(rawBody);
  if (replayId) {
    const existing = await db
      .select({ id: batches.id, userId: batches.userId })
      .from(batches)
      .where(eq(batches.id, replayId))
      .limit(1);
    const row = existing[0];
    if (row) {
      if (row.userId !== dataUserId) {
        throw new ApiError("INVALID_INPUT", "This clientId is already in use.", 409);
      }
      const body: BatchResponse = { batch: await viewOrThrow(db, dataUserId, replayId) };
      return c.json(body);
    }
  }

  const system = await systemFor(db, dataUserId, input.systemId);
  const crop = await cropFor(db, dataUserId, input.cropId);
  const nextCrop = input.nextCropId ? await cropFor(db, dataUserId, input.nextCropId) : null;
  await ensureCapacity(db, system, input.slotsUsed);
  const startedAt = normaliseStartedAt(now, input.startedAt);
  const dates = computeBatchDates({
    startedAt,
    crop,
    nextCrop,
    abIntervalDays: crop.abIntervalDays,
  });

  const id = replayId ?? crypto.randomUUID();
  const newBatch: NewBatchRow = {
    id,
    userId: dataUserId,
    systemId: system.id,
    cropId: crop.id,
    nextCropId: nextCrop?.id ?? null,
    slotsUsed: input.slotsUsed,
    stage: "germination",
    status: "active",
    startedAt: dates.startedAt,
    transplantedAt: null,
    stageChangedAt: dates.startedAt,
    expectedHarvestAt: dates.expectedHarvestAt,
    nextGerminateAt: dates.nextGerminateAt,
    nextAbDueAt: dates.nextAbDueAt,
    parentBatchId: null,
    createdAt: now,
    updatedAt: now,
  };
  try {
    // One conditional INSERT ... SELECT: capacity is re-checked atomically by D1, so
    // two concurrent creates cannot oversubscribe the system.
    const { inserted } = await insertBatchGuarded(db, newBatch);
    if (!inserted) {
      throw slotsExceededError(system, await usedSlots(db, system.id));
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (replayId && isUniqueConstraintError(error)) {
      // Two replays of the same clientId raced past the pre-check: the winner's row is
      // the stored batch, so return it instead of failing the retry.
      const stored = await loadBatchRow(db, dataUserId, replayId);
      if (stored) {
        const body: BatchResponse = { batch: await viewOrThrow(db, dataUserId, replayId) };
        return c.json(body);
      }
      throw new ApiError("INVALID_INPUT", "This clientId is already in use.", 409);
    }
    throw error;
  }
  if (input.note) {
    await insertLogIfAbsent(db, {
      id: crypto.randomUUID(),
      batchId: id,
      userId: dataUserId,
      logType: "note",
      note: input.note,
      createdAt: now,
    });
  }
  const body: BatchResponse = { batch: await viewOrThrow(db, dataUserId, id) };
  return c.json(body);
});

batchRoutes.get("/:id", async (c) => {
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const batch = await loadBatchRow(db, dataUserId, c.req.param("id"));
  if (!batch) throw new ApiError("NOT_FOUND", "Batch not found.", 404);
  const body: BatchResponse = { batch: await viewOrThrow(db, dataUserId, batch.id) };
  return c.json(body);
});

batchRoutes.patch("/:id", async (c) => {
  const now = nowOf(c);
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const batch = await batchOrThrow(db, dataUserId, c.req.param("id"));
  const input = await readBody(c, updateBatchSchema);

  const updates: Partial<typeof batches.$inferInsert> = {};
  if (input.slotsUsed !== undefined) {
    const system = await systemFor(db, dataUserId, batch.systemId);
    await ensureCapacity(db, system, input.slotsUsed, batch.id);
    updates.slotsUsed = input.slotsUsed;
  }
  if (input.nextCropId !== undefined) {
    const crop = await cropFor(db, dataUserId, batch.cropId);
    const nextCrop = input.nextCropId ? await cropFor(db, dataUserId, input.nextCropId) : null;
    const dates = computeBatchDates({
      startedAt: batch.startedAt,
      crop,
      nextCrop,
      abIntervalDays: crop.abIntervalDays,
    });
    updates.nextCropId = nextCrop?.id ?? null;
    updates.nextGerminateAt = dates.nextGerminateAt;
  }
  if (Object.keys(updates).length > 0) {
    updates.updatedAt = now;
    await db.update(batches).set(updates).where(eq(batches.id, batch.id));
  }
  const body: BatchResponse = { batch: await viewOrThrow(db, dataUserId, batch.id) };
  return c.json(body);
});

batchRoutes.post("/:id/start-nursery", async (c) => {
  const now = nowOf(c);
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const parent = await batchOrThrow(db, dataUserId, c.req.param("id"));
  const input = await readBody(c, startNurserySchema);

  if (parent.status !== "active") {
    throw new ApiError("INVALID_INPUT", "Only active batches can start a nursery batch.", 409);
  }
  const existingChildren = await db
    .select({ id: batches.id })
    .from(batches)
    .where(eq(batches.parentBatchId, parent.id))
    .limit(1);
  if (existingChildren.length > 0) {
    throw new ApiError("INVALID_INPUT", "This batch already has a nursery batch.", 409);
  }

  const system = await systemFor(db, dataUserId, parent.systemId);
  const crop = await cropFor(db, dataUserId, input.cropId ?? parent.nextCropId ?? parent.cropId);
  // The succession batch takes over the parent's growing slots, so it inherits the
  // parent's slot count and may reuse those slots while the parent is still in place.
  const slotsUsed = input.slotsUsed ?? parent.slotsUsed;
  await ensureCapacity(db, system, slotsUsed, parent.id);
  const startedAt = normaliseStartedAt(now, input.startedAt);
  const dates = computeBatchDates({
    startedAt,
    crop,
    nextCrop: null,
    abIntervalDays: crop.abIntervalDays,
  });

  const id = crypto.randomUUID();
  const newBatch: NewBatchRow = {
    id,
    userId: dataUserId,
    systemId: system.id,
    cropId: crop.id,
    nextCropId: null,
    slotsUsed,
    stage: "germination",
    status: "active",
    startedAt: dates.startedAt,
    transplantedAt: null,
    stageChangedAt: dates.startedAt,
    expectedHarvestAt: dates.expectedHarvestAt,
    nextGerminateAt: null,
    nextAbDueAt: dates.nextAbDueAt,
    parentBatchId: parent.id,
    createdAt: now,
    updatedAt: now,
  };
  try {
    // One conditional INSERT ... SELECT enforces both capacity and one-child-per-parent
    // atomically; the partial unique index is the backstop if two requests still race.
    const { inserted } = await insertBatchGuarded(db, newBatch, {
      requireActiveParent: true,
      enforceParentChildUnique: true,
    });
    if (!inserted) await throwNurseryConflict(db, dataUserId, parent.id, system);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (isUniqueConstraintError(error)) {
      await throwNurseryConflict(db, dataUserId, parent.id, system);
    }
    throw error;
  }
  if (input.note) {
    await insertLogIfAbsent(db, {
      id: crypto.randomUUID(),
      batchId: id,
      userId: dataUserId,
      logType: "note",
      note: input.note,
      createdAt: now,
    });
  }
  // The parent's next_germinate_at is retained for the record; the task disappears because
  // `childBatchId` becomes non-null in the hydrated view.
  const body: StartNurseryResponse = {
    batch: await viewOrThrow(db, dataUserId, id),
    parent: await viewOrThrow(db, dataUserId, parent.id),
  };
  return c.json(body);
});

batchRoutes.post("/:id/cancel", async (c) => {
  const now = nowOf(c);
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const batch = await batchOrThrow(db, dataUserId, c.req.param("id"));
  const input = await readBody(c, cancelBatchSchema);
  if (batch.status !== "active") {
    throw new ApiError("INVALID_INPUT", "Only active batches can be cancelled.", 409);
  }
  // Status predicate + changes check: a concurrent cancel/harvest can only win once.
  const cancelled = await cancelBatchIfActive(db, batch.id, dataUserId, now);
  if (!cancelled) {
    throw new ApiError("INVALID_INPUT", "Only active batches can be cancelled.", 409);
  }
  if (input.note) {
    await insertLogIfAbsent(db, {
      id: input.clientId ?? crypto.randomUUID(),
      batchId: batch.id,
      userId: dataUserId,
      logType: "note",
      note: input.note,
      createdAt: now,
    });
  }
  const body: BatchResponse = { batch: await viewOrThrow(db, dataUserId, batch.id) };
  return c.json(body);
});

batchRoutes.patch("/:id/stage", async (c) => {
  const now = nowOf(c);
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const batch = await batchOrThrow(db, dataUserId, c.req.param("id"));
  const input = await readBody(c, advanceStageSchema);

  const replayed = await replayMutation(db, dataUserId, batch.id, input.clientId);
  if (replayed) return c.json(replayed);

  if (batch.status !== "active") {
    throw new ApiError("INVALID_INPUT", "Only active batches can change stage.", 409);
  }
  const current = batch.stage as Stage;
  const target = input.stage;
  const isHarvest = target === "harvested";
  if (!isHarvest) {
    const expected = nextStage(current);
    if (expected === null || target !== expected) {
      throw new ApiError(
        "INVALID_INPUT",
        "Stages advance one step at a time (or straight to harvested).",
        400,
      );
    }
  } else if (current === "harvested") {
    throw new ApiError("INVALID_INPUT", "This batch is already harvested.", 409);
  }

  // Status- and stage-guarded UPDATE: two concurrent advance requests cannot both win.
  const advanced = await advanceBatchStageIfCurrent(db, {
    batchId: batch.id,
    userId: dataUserId,
    fromStage: current,
    toStage: target,
    toStatus: isHarvest ? "completed" : "active",
    now,
  });
  if (!advanced) {
    const fresh = await loadBatchRow(db, dataUserId, batch.id);
    if (!fresh || fresh.status !== "active") {
      throw new ApiError("INVALID_INPUT", "Only active batches can change stage.", 409);
    }
    throw new ApiError(
      "INVALID_INPUT",
      "This batch has already changed stage. Reload and try again.",
      409,
    );
  }
  const { row } = await insertLogIfAbsent(db, {
    id: input.clientId ?? crypto.randomUUID(),
    batchId: batch.id,
    userId: dataUserId,
    logType: isHarvest ? "harvest" : "stage_change",
    createdAt: now,
  });
  const body: BatchMutationResponse = {
    batch: await viewOrThrow(db, dataUserId, batch.id),
    log: toLogView(row),
  };
  return c.json(body);
});

batchRoutes.post("/:id/ab-topup", async (c) => {
  const now = nowOf(c);
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const batch = await batchOrThrow(db, dataUserId, c.req.param("id"));
  const input = await readBody(c, abTopUpSchema);

  const replayed = await replayMutation(db, dataUserId, batch.id, input.clientId);
  if (replayed) return c.json(replayed);

  if (batch.status !== "active") {
    throw new ApiError("INVALID_INPUT", "Only active batches can be topped up.", 409);
  }
  const crop = await cropFor(db, dataUserId, batch.cropId);
  const { row } = await insertLogIfAbsent(db, {
    id: input.clientId ?? crypto.randomUUID(),
    batchId: batch.id,
    userId: dataUserId,
    logType: "ab_topup",
    note: input.note ?? null,
    amountMl: input.amountMl ?? null,
    createdAt: now,
  });
  // Reschedule from the top-up day (MYT midnight), never from "now + interval".
  await db
    .update(batches)
    .set({ nextAbDueAt: nextAbDueAfterTopUp(now, crop.abIntervalDays), updatedAt: now })
    .where(eq(batches.id, batch.id));
  const body: BatchMutationResponse = {
    batch: await viewOrThrow(db, dataUserId, batch.id),
    log: toLogView(row),
  };
  return c.json(body);
});

batchRoutes.post("/:id/notes", async (c) => {
  const now = nowOf(c);
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const batch = await batchOrThrow(db, dataUserId, c.req.param("id"));
  const input = await readBody(c, noteSchema);

  const replayed = await replayMutation(db, dataUserId, batch.id, input.clientId);
  if (replayed) return c.json({ log: replayed.log } satisfies LogResponse);

  const { row } = await insertLogIfAbsent(db, {
    id: input.clientId ?? crypto.randomUUID(),
    batchId: batch.id,
    userId: dataUserId,
    logType: "note",
    note: input.note,
    createdAt: now,
  });
  const body: LogResponse = { log: toLogView(row) };
  return c.json(body);
});

batchRoutes.get("/:id/logs", async (c) => {
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const batch = await batchOrThrow(db, dataUserId, c.req.param("id"));
  const body: LogsResponse = { logs: await loadLogViews(db, dataUserId, batch.id) };
  return c.json(body);
});

/**
 * Delete one log entry. Logs are an append-only history for display purposes, but a
 * mistaken/misleading entry should be removable by the household: deletion removes the
 * log row (and its R2 photo) only — never the batch's stage, dates, AB schedule or the
 * other logs, because rewriting past state from a ledger row would invent history.
 */
batchRoutes.delete("/:id/logs/:logId", async (c) => {
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const batch = await batchOrThrow(db, dataUserId, c.req.param("id"));
  const deleted = await deleteBatchLog(db, dataUserId, batch.id, c.req.param("logId"));
  if (!deleted) throw new ApiError("NOT_FOUND", "Log not found.", 404);
  const key = deleted.photoR2Key;
  if (key !== null && key.startsWith(`photos/${dataUserId}/`)) {
    // D1 is authoritative; a failed R2 purge is logged and must not fail the request.
    try {
      await c.env.PHOTOS.delete(key);
    } catch (error) {
      console.error("log delete: failed to purge R2 photo", key, error);
    }
  }
  return c.body(null, 204);
});
