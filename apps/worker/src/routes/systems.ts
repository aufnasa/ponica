import {
  METHOD_PRESETS,
  createSystemSchema,
  deriveSystemViews,
  updateSystemSchema,
  type SystemDetailResponse,
  type SystemResponse,
  type SystemView,
  type SystemsResponse,
} from "@ponica/shared";
import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/context.js";
import { toHydroSystem } from "../db/mappers.js";
import {
  deleteSystemCascade,
  hydrateBatchViews,
  loadBatchViews,
  loadSystemRow,
  loadSystemRows,
  usedSlots,
} from "../db/queries.js";
import { batches, hydroSystems, type NewHydroSystemRow } from "../db/schema.js";
import type { AppEnv } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { nowOf, readBody, requireDataUserId } from "../lib/http.js";

type Db = ReturnType<typeof getDb>;

export const systemRoutes = new Hono<AppEnv>();

async function systemViewFor(db: Db, userId: string, systemId: string): Promise<SystemView> {
  const row = await loadSystemRow(db, userId, systemId);
  if (!row) throw new ApiError("NOT_FOUND", "System not found.", 404);
  const activeBatches = await loadBatchViews(db, userId, ["active"]);
  const view = deriveSystemViews(
    [toHydroSystem(row)],
    activeBatches.filter((batch) => batch.systemId === systemId),
  )[0];
  if (!view) throw new ApiError("NOT_FOUND", "System not found.", 404);
  return view;
}

systemRoutes.get("/", async (c) => {
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const systemRows = await loadSystemRows(db, dataUserId);
  const activeBatches = await loadBatchViews(db, dataUserId, ["active"]);
  const body: SystemsResponse = {
    systems: deriveSystemViews(systemRows.map(toHydroSystem), activeBatches),
  };
  return c.json(body);
});

systemRoutes.post("/", async (c) => {
  const now = nowOf(c);
  const dataUserId = requireDataUserId(c);
  const input = await readBody(c, createSystemSchema);
  const db = getDb(c.env.DB);

  const id = crypto.randomUUID();
  const row: NewHydroSystemRow = {
    id,
    userId: dataUserId,
    name: input.name,
    method: input.method,
    totalSlots: input.totalSlots,
    defaultAbIntervalDays:
      input.defaultAbIntervalDays ?? METHOD_PRESETS[input.method].defaultAbIntervalDays,
    createdAt: now,
  };
  await db.insert(hydroSystems).values(row);
  const body: SystemResponse = { system: await systemViewFor(db, dataUserId, id) };
  return c.json(body);
});

systemRoutes.get("/:id", async (c) => {
  const dataUserId = requireDataUserId(c);
  const systemId = c.req.param("id");
  const db = getDb(c.env.DB);
  const row = await loadSystemRow(db, dataUserId, systemId);
  if (!row) throw new ApiError("NOT_FOUND", "System not found.", 404);
  const batchRows = await db
    .select()
    .from(batches)
    .where(and(eq(batches.userId, dataUserId), eq(batches.systemId, systemId)))
    .orderBy(desc(batches.createdAt));
  const batchViews = await hydrateBatchViews(db, dataUserId, batchRows);
  const system = deriveSystemViews([toHydroSystem(row)], batchViews)[0];
  if (!system) throw new ApiError("INTERNAL", "System could not be loaded.", 500);
  const body: SystemDetailResponse = { system, batches: batchViews };
  return c.json(body);
});

systemRoutes.patch("/:id", async (c) => {
  const dataUserId = requireDataUserId(c);
  const systemId = c.req.param("id");
  const input = await readBody(c, updateSystemSchema);
  const db = getDb(c.env.DB);
  const row = await loadSystemRow(db, dataUserId, systemId);
  if (!row) throw new ApiError("NOT_FOUND", "System not found.", 404);

  if (input.totalSlots !== undefined) {
    const occupied = await usedSlots(db, systemId);
    if (input.totalSlots < occupied) {
      throw new ApiError(
        "INVALID_INPUT",
        `Total slots cannot be lower than the ${occupied} slots used by active batches.`,
        409,
      );
    }
  }

  const update: Partial<NewHydroSystemRow> = {};
  if (input.name !== undefined) update.name = input.name;
  if (input.method !== undefined) update.method = input.method;
  if (input.totalSlots !== undefined) update.totalSlots = input.totalSlots;
  if (input.defaultAbIntervalDays !== undefined) {
    update.defaultAbIntervalDays = input.defaultAbIntervalDays;
  }
  if (Object.keys(update).length > 0) {
    await db.update(hydroSystems).set(update).where(eq(hydroSystems.id, systemId));
  }
  const body: SystemResponse = { system: await systemViewFor(db, dataUserId, systemId) };
  return c.json(body);
});

systemRoutes.delete("/:id", async (c) => {
  const dataUserId = requireDataUserId(c);
  const systemId = c.req.param("id");
  const db = getDb(c.env.DB);
  const row = await loadSystemRow(db, dataUserId, systemId);
  if (!row) throw new ApiError("NOT_FOUND", "System not found.", 404);
  // Cascade the D1 rows, then purge the system's photo objects from R2 in bounded
  // batches (best-effort: the D1 deletion is authoritative).
  await deleteSystemCascade(db, systemId, c.env.PHOTOS);
  return c.body(null, 204);
});
