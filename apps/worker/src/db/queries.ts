import {
  CROP_PRESETS,
  deriveRecentActivity,
  deriveSystemViews,
  type BatchStatus,
  type BatchView,
  type Crop,
  type HealthStatus,
  type LogType,
  type LogView,
  type RecentActivity,
  type SystemView,
} from "@ponica/shared";
import { and, count, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { Db } from "./context.js";
import {
  photoUrlFor,
  toBatchLog,
  toBatchViewBase,
  toCrop,
  toLogView,
} from "./mappers.js";
import {
  batchLogs,
  batches,
  crops,
  hydroSystems,
  sessions,
  userSettings,
  users,
  pushSubscriptions,
  type BatchLogRow,
  type BatchRow,
  type CropRow,
  type HydroSystemRow,
  type PushSubscriptionRow,
} from "./schema.js";

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

export async function loadSystemRows(db: Db, userId: string): Promise<HydroSystemRow[]> {
  return db
    .select()
    .from(hydroSystems)
    .where(eq(hydroSystems.userId, userId))
    .orderBy(hydroSystems.createdAt);
}

/** All crops visible to a user: built-in presets plus their custom crops. */
export async function loadCropRows(db: Db, userId: string): Promise<CropRow[]> {
  return db
    .select()
    .from(crops)
    .where(or(eq(crops.isPreset, true), eq(crops.userId, userId)));
}

/** Preset order follows `CROP_PRESETS` (spec §6.3); custom crops alphabetically after. */
export function sortCrops(rows: CropRow[]): CropRow[] {
  const presetOrder = new Map(CROP_PRESETS.map((preset, index) => [preset.id, index]));
  return [...rows].sort((left, right) => {
    if (left.isPreset !== right.isPreset) return left.isPreset ? -1 : 1;
    if (left.isPreset && right.isPreset) {
      return (presetOrder.get(left.id) ?? 999) - (presetOrder.get(right.id) ?? 999);
    }
    return left.nameEn.localeCompare(right.nameEn);
  });
}

export async function loadCrops(db: Db, userId: string): Promise<Crop[]> {
  const rows = await loadCropRows(db, userId);
  return sortCrops(rows).map(toCrop);
}

/**
 * A crop the user can reference: a preset (user_id NULL) or one of their own crops.
 * Returns null when the id does not exist or belongs to another user.
 */
export async function findCrop(db: Db, userId: string, cropId: string): Promise<CropRow | null> {
  const rows = await db
    .select()
    .from(crops)
    .where(
      and(
        eq(crops.id, cropId),
        or(eq(crops.isPreset, true), eq(crops.userId, userId)),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function loadBatchRows(
  db: Db,
  userId: string,
  statuses?: BatchStatus[],
): Promise<BatchRow[]> {
  const where =
    statuses && statuses.length > 0
      ? and(eq(batches.userId, userId), inArray(batches.status, statuses))
      : eq(batches.userId, userId);
  return db.select().from(batches).where(where).orderBy(desc(batches.createdAt));
}

/**
 * Hydrate batch rows into the full `BatchView` shape: crop, system summary, planned next
 * crop, whether a succession child already exists, and the parent's crop.
 */
export async function hydrateBatchViews(
  db: Db,
  userId: string,
  rows: BatchRow[],
): Promise<BatchView[]> {
  if (rows.length === 0) return [];
  const batchIds = rows.map((row) => row.id);
  const systemIds = unique(rows.map((row) => row.systemId));

  const [systemRows, cropRows] = await Promise.all([
    db
      .select()
      .from(hydroSystems)
      .where(and(eq(hydroSystems.userId, userId), inArray(hydroSystems.id, systemIds))),
    loadCropRows(db, userId),
  ]);
  const systemById = new Map(systemRows.map((row) => [row.id, row]));
  const cropById = new Map(cropRows.map((row) => [row.id, row]));

  const childRows = await db
    .select({ id: batches.id, parentBatchId: batches.parentBatchId })
    .from(batches)
    .where(and(eq(batches.userId, userId), inArray(batches.parentBatchId, batchIds)));
  const childByParent = new Map<string, string>();
  for (const child of childRows) {
    if (child.parentBatchId !== null) childByParent.set(child.parentBatchId, child.id);
  }

  const parentIds = unique(
    rows.map((row) => row.parentBatchId).filter((id): id is string => id !== null),
  );
  const parentById = new Map<string, BatchRow>();
  if (parentIds.length > 0) {
    const parentRows = await db
      .select()
      .from(batches)
      .where(and(eq(batches.userId, userId), inArray(batches.id, parentIds)));
    for (const parent of parentRows) parentById.set(parent.id, parent);
  }

  const views: BatchView[] = [];
  for (const row of rows) {
    const system = systemById.get(row.systemId);
    const crop = cropById.get(row.cropId);
    if (!system || !crop) continue;
    const parent = row.parentBatchId ? parentById.get(row.parentBatchId) : undefined;
    const parentCrop = parent ? cropById.get(parent.cropId) ?? null : null;
    const nextCrop = row.nextCropId ? cropById.get(row.nextCropId) ?? null : null;
    views.push(
      toBatchViewBase(row, crop, system, {
        nextCrop,
        childBatchId: childByParent.get(row.id) ?? null,
        parentCrop,
      }),
    );
  }
  return views;
}

export async function loadBatchViews(
  db: Db,
  userId: string,
  statuses?: BatchStatus[],
): Promise<BatchView[]> {
  const rows = await loadBatchRows(db, userId, statuses);
  return hydrateBatchViews(db, userId, rows);
}

export async function loadBatchView(
  db: Db,
  userId: string,
  batchId: string,
): Promise<BatchView | null> {
  const rows = await db
    .select()
    .from(batches)
    .where(and(eq(batches.id, batchId), eq(batches.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const views = await hydrateBatchViews(db, userId, [row]);
  return views[0] ?? null;
}

export async function loadBatchRow(
  db: Db,
  userId: string,
  batchId: string,
): Promise<BatchRow | null> {
  const rows = await db
    .select()
    .from(batches)
    .where(and(eq(batches.id, batchId), eq(batches.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function loadSystemRow(
  db: Db,
  userId: string,
  systemId: string,
): Promise<HydroSystemRow | null> {
  const rows = await db
    .select()
    .from(hydroSystems)
    .where(and(eq(hydroSystems.id, systemId), eq(hydroSystems.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

/** System summaries with slots/due data from active batches (shared derivation). */
export async function loadSystemViews(db: Db, userId: string): Promise<SystemView[]> {
  const [systemRows, activeBatches] = await Promise.all([
    loadSystemRows(db, userId),
    loadBatchViews(db, userId, ["active"]),
  ]);
  return deriveSystemViews(systemRows.map((row) => ({
    id: row.id,
    userId: row.userId,
    name: row.name,
    method: row.method as SystemView["method"],
    totalSlots: row.totalSlots,
    defaultAbIntervalDays: row.defaultAbIntervalDays,
    createdAt: row.createdAt,
  })), activeBatches);
}

/** Slots currently occupied by active batches of a system (optionally excluding one batch). */
export async function usedSlots(
  db: Db,
  systemId: string,
  excludeBatchId?: string,
): Promise<number> {
  const rows = await db
    .select({ slotsUsed: batches.slotsUsed, id: batches.id })
    .from(batches)
    .where(and(eq(batches.systemId, systemId), eq(batches.status, "active")));
  return rows
    .filter((row) => row.id !== excludeBatchId)
    .reduce((sum, row) => sum + row.slotsUsed, 0);
}

export async function loadLogRows(
  db: Db,
  userId: string,
  batchId: string,
): Promise<BatchLogRow[]> {
  return db
    .select()
    .from(batchLogs)
    .where(and(eq(batchLogs.batchId, batchId), eq(batchLogs.userId, userId)))
    .orderBy(desc(batchLogs.createdAt), desc(batchLogs.id));
}

export async function loadLogViews(
  db: Db,
  userId: string,
  batchId: string,
): Promise<LogView[]> {
  const rows = await loadLogRows(db, userId, batchId);
  return rows.map(toLogView);
}

export async function findLog(
  db: Db,
  userId: string,
  logId: string,
): Promise<BatchLogRow | null> {
  const rows = await db
    .select()
    .from(batchLogs)
    .where(and(eq(batchLogs.id, logId), eq(batchLogs.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

export interface NewLogInput {
  id: string;
  batchId: string;
  userId: string;
  logType: LogType;
  note?: string | null;
  photoR2Key?: string | null;
  aiHealthStatus?: HealthStatus | null;
  aiRawJson?: string | null;
  amountMl?: number | null;
  createdAt: number;
}

export interface InsertLogResult {
  row: BatchLogRow;
  inserted: boolean;
}

/**
 * Idempotent log write. The log id is the client-supplied UUID (`clientId`) when the
 * offline queue replays a mutation, so the write is a literal `INSERT OR IGNORE`: the
 * second request is a no-op that returns the already-stored row.
 */
export async function insertLogIfAbsent(db: Db, input: NewLogInput): Promise<InsertLogResult> {
  const result = await db.$client
    .prepare(
      `INSERT OR IGNORE INTO batch_logs
         (id, batch_id, user_id, log_type, note, photo_r2_key, ai_health_status, ai_raw_json, amount_ml, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.id,
      input.batchId,
      input.userId,
      input.logType,
      input.note ?? null,
      input.photoR2Key ?? null,
      input.aiHealthStatus ?? null,
      input.aiRawJson ?? null,
      input.amountMl ?? null,
      input.createdAt,
    )
    .run();
  const changes = Number(result.meta?.changes ?? 0);
  const rows = await db.select().from(batchLogs).where(eq(batchLogs.id, input.id)).limit(1);
  const row = rows[0];
  if (!row) throw new Error(`Failed to read back log ${input.id}`);
  return { row, inserted: changes > 0 };
}

/** Newest activity for the dashboard (joined to crop/system via BatchView). */
export async function loadRecentActivities(
  db: Db,
  userId: string,
  limit = 3,
): Promise<RecentActivity[]> {
  const logRows = await db
    .select()
    .from(batchLogs)
    .where(eq(batchLogs.userId, userId))
    .orderBy(desc(batchLogs.createdAt))
    .limit(20);
  if (logRows.length === 0) return [];
  const batchIds = unique(logRows.map((row) => row.batchId));
  const batchRows = await db
    .select()
    .from(batches)
    .where(and(eq(batches.userId, userId), inArray(batches.id, batchIds)));
  const views = await hydrateBatchViews(db, userId, batchRows);
  const viewById = new Map(views.map((view) => [view.id, view]));
  const activities: RecentActivity[] = [];
  for (const log of logRows) {
    const batch = viewById.get(log.batchId);
    if (!batch) continue;
    const legacy = toBatchLog(log);
    activities.push({
      id: legacy.id,
      batchId: legacy.batchId,
      logType: legacy.logType,
      note: legacy.note,
      aiHealthStatus: legacy.aiHealthStatus,
      createdAt: legacy.createdAt,
      crop: {
        id: batch.crop.id,
        nameEn: batch.crop.nameEn,
        nameMs: batch.crop.nameMs,
        tone: batch.crop.tone,
        isPreset: batch.crop.isPreset,
      },
      systemName: batch.system.name,
    });
  }
  return deriveRecentActivity(activities, limit);
}

export async function deleteSystemCascade(db: Db, systemId: string): Promise<void> {
  const batchRows = await db
    .select({ id: batches.id })
    .from(batches)
    .where(eq(batches.systemId, systemId));
  const batchIds = batchRows.map((row) => row.id);
  if (batchIds.length > 0) {
    await db.delete(batchLogs).where(inArray(batchLogs.batchId, batchIds));
    await db.delete(batches).where(inArray(batches.id, batchIds));
  }
  await db.delete(hydroSystems).where(eq(hydroSystems.id, systemId));
}

/* ---------------------------- household accounts ---------------------------- */

export async function loadUserRow(
  db: Db,
  userId: string,
): Promise<import("./schema.js").UserRow | null> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return rows[0] ?? null;
}

/** Owner account + every member pointing at it (owner is included). */
export async function loadHouseholdUsers(
  db: Db,
  ownerId: string,
): Promise<import("./schema.js").UserRow[]> {
  return db
    .select()
    .from(users)
    .where(or(eq(users.id, ownerId), eq(users.householdId, ownerId)));
}

/** Members only (excludes the owner), used for deletion guards. */
export async function countHouseholdMembers(db: Db, ownerId: string): Promise<number> {
  const rows = await db
    .select({ value: count() })
    .from(users)
    .where(and(eq(users.householdId, ownerId), ne(users.id, ownerId)));
  return Number(rows[0]?.value ?? 0);
}

/**
 * Account-scoped rows only: sessions, settings and push subscriptions. Household garden
 * data (systems/batches/logs/crops) is owned by `dataUserId` and is never touched here.
 */
export async function deleteAccountScopedRows(db: Db, userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
  await db.delete(userSettings).where(eq(userSettings.userId, userId));
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
}

/** Full household cascade for the sole owner (data + account rows). */
export async function deleteAccountCascade(db: Db, userId: string): Promise<void> {
  await db.delete(batchLogs).where(eq(batchLogs.userId, userId));
  await db.delete(batches).where(eq(batches.userId, userId));
  await db.delete(hydroSystems).where(eq(hydroSystems.userId, userId));
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  // Sessions/settings/custom crops/users are removed with the final user delete via FK
  // cascade; deleting them explicitly keeps the Worker correct even if D1 foreign keys
  // are disabled.
  await db.$client
    .prepare("DELETE FROM sessions WHERE user_id = ?")
    .bind(userId)
    .run();
  await db.$client
    .prepare("DELETE FROM user_settings WHERE user_id = ?")
    .bind(userId)
    .run();
  await db.$client
    .prepare("DELETE FROM crops WHERE user_id = ?")
    .bind(userId)
    .run();
  await db.$client
    .prepare("DELETE FROM users WHERE id = ?")
    .bind(userId)
    .run();
}

export async function loadSubscriptions(
  db: Db,
  userId: string,
): Promise<PushSubscriptionRow[]> {
  return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
}

export async function loadSubscriptionsForUsers(
  db: Db,
  userIds: string[],
): Promise<PushSubscriptionRow[]> {
  if (userIds.length === 0) return [];
  return db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds));
}

export async function deleteSubscriptionsByIds(db: Db, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, ids));
}

export { photoUrlFor, toLogView };
