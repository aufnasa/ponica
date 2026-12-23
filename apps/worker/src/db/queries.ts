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
  type NewBatchRow,
  type PushSubscriptionRow,
} from "./schema.js";

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/* ----------------------------- D1 size helpers ----------------------------- */

/**
 * D1 accepts at most 100 bound parameters per statement. Keep a margin so one chunked
 * `inArray` plus the query's own parameters can never trip that ceiling.
 */
export const D1_MAX_BOUND_PARAMS = 90;

/** Split row-derived id lists into statements that fit D1's parameter ceiling. */
export function chunkValues<T>(values: readonly T[], size: number = D1_MAX_BOUND_PARAMS): T[][] {
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error("chunk size must be a positive integer");
  }
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

/** D1/Workers errors are plain `Error`s; a duplicate key must map to a 409, not a 500. */
export function isUniqueConstraintError(error: unknown): boolean {
  if (error instanceof Error) return error.message.toLowerCase().includes("unique constraint");
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message: unknown }).message).toLowerCase().includes("unique constraint");
  }
  return false;
}

/* ------------------------------- R2 lifecycle ------------------------------- */

/** R2 `delete` accepts up to 1 000 keys per call; bound our batches well below that. */
export const R2_DELETE_CHUNK_SIZE = 100;
/** `list` page size while walking a photo prefix. */
export const R2_LIST_PAGE_SIZE = 1_000;

export interface R2DeletePrefixOptions {
  /**
   * Optional key filter (e.g. only the photo keys of the batches being deleted). Keys are
   * filtered before the delete chunks are built, so deleted batch sizes stay bounded.
   */
  shouldDelete?: (key: string) => boolean;
}

/**
 * Delete every R2 object under `prefix`, walking list pages and deleting keys in bounded
 * chunks so photo cleanup never buffers an unbounded key list or exceeds R2 request
 * limits. Throws on storage failure; callers decide whether that is fatal.
 */
export async function deleteR2Prefix(
  photos: R2Bucket,
  prefix: string,
  options: R2DeletePrefixOptions = {},
): Promise<number> {
  let cursor: string | undefined;
  let deleted = 0;
  do {
    const page = await photos.list({
      prefix,
      limit: R2_LIST_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });
    const keys = page.objects
      .map((object) => object.key)
      .filter((key) => options.shouldDelete?.(key) ?? true);
    for (const chunk of chunkValues(keys, R2_DELETE_CHUNK_SIZE)) {
      await photos.delete(chunk);
      deleted += chunk.length;
    }
    cursor = page.truncated && page.cursor ? page.cursor : undefined;
  } while (cursor);
  return deleted;
}

/**
 * Best-effort photo purge for a destructive cascade: a failed R2 call must be visible in
 * the logs but must never turn a successful D1 deletion into a 500 for the caller.
 */
export async function deletePhotoPrefixesBestEffort(
  photos: R2Bucket,
  label: string,
  prefixes: string[],
): Promise<void> {
  for (const prefix of prefixes) {
    try {
      await deleteR2Prefix(photos, prefix);
    } catch (error) {
      console.error(`${label}: failed to purge R2 photo prefix ${prefix}`, error);
    }
  }
}

/**
 * Purge the photos of the batches being deleted. One list walk per owning household (the
 * keys are `photos/{ownerId}/{batchId}/…`, so the batch id is the third path segment),
 * which keeps the R2 subrequest count low on a large system. Best-effort like the rest of
 * the cascade cleanup.
 */
export async function deleteBatchPhotoPrefixesBestEffort(
  photos: R2Bucket,
  label: string,
  batchRows: Array<{ batchId: string; userId: string }>,
): Promise<void> {
  const idsByOwner = new Map<string, Set<string>>();
  for (const row of batchRows) {
    const ids = idsByOwner.get(row.userId) ?? new Set<string>();
    ids.add(row.batchId);
    idsByOwner.set(row.userId, ids);
  }
  for (const [ownerId, batchIds] of idsByOwner) {
    try {
      await deleteR2Prefix(photos, `photos/${ownerId}/`, {
        shouldDelete: (key) => batchIds.has(key.split("/")[2] ?? ""),
      });
    } catch (error) {
      console.error(`${label}: failed to purge R2 photos for deleted batches of ${ownerId}`, error);
    }
  }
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
 * Load systems for a batch page. System ids come from row data, so the lookup is chunked
 * to stay under D1's bound-parameter ceiling on a large "all batches" page.
 */
async function loadSystemsForBatchIds(
  db: Db,
  userId: string,
  systemIds: string[],
): Promise<HydroSystemRow[]> {
  const rows: HydroSystemRow[] = [];
  for (const chunk of chunkValues(systemIds)) {
    rows.push(
      ...(await db
        .select()
        .from(hydroSystems)
        .where(and(eq(hydroSystems.userId, userId), inArray(hydroSystems.id, chunk)))),
    );
  }
  return rows;
}

/**
 * Hydrate batch rows into the full `BatchView` shape: crop, system summary, planned next
 * crop, whether a succession child already exists, and the parent's crop. Every id list
 * derived from the rows is chunked for D1's parameter ceiling.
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
    loadSystemsForBatchIds(db, userId, systemIds),
    loadCropRows(db, userId),
  ]);
  const systemById = new Map(systemRows.map((row) => [row.id, row]));
  const cropById = new Map(cropRows.map((row) => [row.id, row]));

  const childRows: Array<{ id: string; parentBatchId: string | null }> = [];
  for (const chunk of chunkValues(batchIds)) {
    childRows.push(
      ...(await db
        .select({ id: batches.id, parentBatchId: batches.parentBatchId })
        .from(batches)
        .where(and(eq(batches.userId, userId), inArray(batches.parentBatchId, chunk)))),
    );
  }
  const childByParent = new Map<string, string>();
  for (const child of childRows) {
    if (child.parentBatchId !== null) childByParent.set(child.parentBatchId, child.id);
  }

  const parentIds = unique(
    rows.map((row) => row.parentBatchId).filter((id): id is string => id !== null),
  );
  const parentById = new Map<string, BatchRow>();
  if (parentIds.length > 0) {
    const parentRows: BatchRow[] = [];
    for (const chunk of chunkValues(parentIds)) {
      parentRows.push(
        ...(await db
          .select()
          .from(batches)
          .where(and(eq(batches.userId, userId), inArray(batches.id, chunk)))),
      );
    }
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

/**
 * Slots currently occupied by active batches of a system (optionally excluding one batch).
 * A nursery child whose parent is still active does not occupy main-system slots yet, so
 * it is not counted until the parent is harvested or cancelled.
 */
export async function usedSlots(
  db: Db,
  systemId: string,
  excludeBatchId?: string,
): Promise<number> {
  const rows = await db
    .select({ slotsUsed: batches.slotsUsed, id: batches.id, parentBatchId: batches.parentBatchId })
    .from(batches)
    .where(and(eq(batches.systemId, systemId), eq(batches.status, "active")));
  const activeIds = new Set(rows.map((row) => row.id));
  return rows
    .filter(
      (row) =>
        row.id !== excludeBatchId &&
        (row.parentBatchId === null || !activeIds.has(row.parentBatchId)),
    )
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
 *
 * The read-back is deliberately scoped by `user_id` **and** `batch_id`: a client-supplied
 * id must never hydrate another household's log row into this response (IDOR), and the
 * caller's own batch id keeps a replay from crossing batches.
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
  const row = await db.$client
    .prepare(
      `SELECT id, batch_id AS batchId, user_id AS userId, log_type AS logType,
              note, photo_r2_key AS photoR2Key, ai_health_status AS aiHealthStatus,
              ai_raw_json AS aiRawJson, amount_ml AS amountMl, created_at AS createdAt
         FROM batch_logs
        WHERE id = ? AND user_id = ? AND batch_id = ?
        LIMIT 1`,
    )
    .bind(input.id, input.userId, input.batchId)
    .first<BatchLogRow>();
  if (!row) throw new Error(`Failed to read back log ${input.id}`);
  return { row, inserted: changes > 0 };
}

/** One log row for a delete/photo view; scoped by household, batch and log id. */
export interface DeletedLogRow {
  id: string;
  photoR2Key: string | null;
}

/**
 * Deletes one log row. The read and the delete are scoped by `user_id` (household data
 * owner), `batch_id` and `log_id`, so an id from another batch or household can never be
 * deleted; the caller purges the returned R2 photo key afterwards.
 *
 * Deletion is log-only: it never rewrites batch stage, dates or AB schedule.
 */
export async function deleteBatchLog(
  db: Db,
  userId: string,
  batchId: string,
  logId: string,
): Promise<DeletedLogRow | null> {
  const row = await db.$client
    .prepare(
      `SELECT id, photo_r2_key AS photoR2Key
         FROM batch_logs
        WHERE id = ? AND batch_id = ? AND user_id = ?
        LIMIT 1`,
    )
    .bind(logId, batchId, userId)
    .first<DeletedLogRow>();
  if (!row) return null;
  await db.$client
    .prepare(`DELETE FROM batch_logs WHERE id = ? AND batch_id = ? AND user_id = ?`)
    .bind(logId, batchId, userId)
    .run();
  return row;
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
  const batchRows: BatchRow[] = [];
  for (const chunk of chunkValues(batchIds)) {
    batchRows.push(
      ...(await db
        .select()
        .from(batches)
        .where(and(eq(batches.userId, userId), inArray(batches.id, chunk)))),
    );
  }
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

/**
 * Delete a system and its batches/logs, then purge that system's photo prefixes from R2.
 * Photo cleanup is best-effort: the D1 rows are the source of truth and a storage failure
 * is logged, not surfaced as an API error. Batch id lists are chunked for D1's ceiling.
 */
export async function deleteSystemCascade(
  db: Db,
  systemId: string,
  photos?: R2Bucket,
): Promise<void> {
  const batchRows = await db
    .select({ id: batches.id, userId: batches.userId })
    .from(batches)
    .where(eq(batches.systemId, systemId));
  const batchIds = batchRows.map((row) => row.id);
  if (batchIds.length > 0) {
    for (const chunk of chunkValues(batchIds)) {
      await db.delete(batchLogs).where(inArray(batchLogs.batchId, chunk));
    }
    for (const chunk of chunkValues(batchIds)) {
      await db.delete(batches).where(inArray(batches.id, chunk));
    }
  }
  await db.delete(hydroSystems).where(eq(hydroSystems.id, systemId));
  if (photos && batchRows.length > 0) {
    await deleteBatchPhotoPrefixesBestEffort(
      photos,
      "system delete",
      batchRows.map((row) => ({ batchId: row.id, userId: row.userId })),
    );
  }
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

/**
 * Full household cascade for the sole owner (data + account rows), followed by a
 * best-effort purge of every photo object under `photos/{userId}/`. D1 deletion semantics
 * are unchanged; an R2 failure is logged and does not fail the request.
 */
export async function deleteAccountCascade(
  db: Db,
  userId: string,
  photos?: R2Bucket,
): Promise<void> {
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
  if (photos) {
    await deletePhotoPrefixesBestEffort(photos, "account delete", [`photos/${userId}/`]);
  }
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
  const rows: PushSubscriptionRow[] = [];
  for (const chunk of chunkValues(unique(userIds))) {
    rows.push(
      ...(await db
        .select()
        .from(pushSubscriptions)
        .where(inArray(pushSubscriptions.userId, chunk))),
    );
  }
  return rows;
}

export async function deleteSubscriptionsByIds(db: Db, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (const chunk of chunkValues(unique(ids))) {
    await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, chunk));
  }
}

/* --------------------------- batch lifecycle guards --------------------------- */

/** Column order shared by the guarded batch INSERT below (snake_case D1 column names). */
const GUARDED_BATCH_COLUMNS = [
  ["id", "id"],
  ["userId", "user_id"],
  ["systemId", "system_id"],
  ["cropId", "crop_id"],
  ["nextCropId", "next_crop_id"],
  ["slotsUsed", "slots_used"],
  ["stage", "stage"],
  ["status", "status"],
  ["startedAt", "started_at"],
  ["transplantedAt", "transplanted_at"],
  ["stageChangedAt", "stage_changed_at"],
  ["expectedHarvestAt", "expected_harvest_at"],
  ["nextGerminateAt", "next_germinate_at"],
  ["nextAbDueAt", "next_ab_due_at"],
  ["parentBatchId", "parent_batch_id"],
  ["createdAt", "created_at"],
  ["updatedAt", "updated_at"],
] as const satisfies ReadonlyArray<readonly [keyof NewBatchRow, string]>;

export interface GuardedBatchInsertOptions {
  /** Only insert while the parent batch is still active (succession race guard). */
  requireActiveParent?: boolean;
  /**
   * Only insert when no sibling child exists yet. The partial unique index
   * `idx_batches_parent_unique` makes this authoritative when two requests race.
   */
  enforceParentChildUnique?: boolean;
}

/**
 * Capacity-atomic batch insert: one conditional `INSERT … SELECT … WHERE` statement so
 * two concurrent creates can never oversubscribe the same system (the capacity check and
 * the write are the same D1 statement, which D1 serialises). Returns `inserted: false`
 * when the WHERE guard rejected the row — callers translate that into a 409.
 */
export async function insertBatchGuarded(
  db: Db,
  values: NewBatchRow,
  options: GuardedBatchInsertOptions = {},
): Promise<{ inserted: boolean }> {
  const needsParent = options.requireActiveParent === true || options.enforceParentChildUnique === true;
  if (needsParent && !values.parentBatchId) {
    throw new Error("A parent batch id is required for parent-guarded batch inserts");
  }

  // Occupied slots exclude nursery children whose parent is still active (the child is
  // still in the nursery tray), and for a succession insert also exclude the parent whose
  // slots the child is taking over.
  const excludeParent = options.requireActiveParent === true;
  const guards: string[] = [
    `(SELECT COALESCE(SUM(b.slots_used), 0) FROM batches b
       WHERE b.system_id = ? AND b.status = 'active'${excludeParent ? " AND b.id <> ?" : ""}
         AND NOT (b.parent_batch_id IS NOT NULL AND EXISTS (
           SELECT 1 FROM batches p WHERE p.id = b.parent_batch_id AND p.status = 'active'
         ))) + ? <=
     (SELECT total_slots FROM hydro_systems WHERE id = ?)`,
  ];
  const guardBindings: unknown[] = excludeParent
    ? [values.systemId, values.parentBatchId, values.slotsUsed, values.systemId]
    : [values.systemId, values.slotsUsed, values.systemId];
  if (options.requireActiveParent) {
    guards.push("EXISTS (SELECT 1 FROM batches WHERE id = ? AND status = 'active')");
    guardBindings.push(values.parentBatchId);
  }
  if (options.enforceParentChildUnique) {
    guards.push("NOT EXISTS (SELECT 1 FROM batches WHERE parent_batch_id = ?)");
    guardBindings.push(values.parentBatchId);
  }

  const columns = GUARDED_BATCH_COLUMNS.map(([, column]) => column).join(", ");
  const placeholders = GUARDED_BATCH_COLUMNS.map(() => "?").join(", ");
  const values_ = GUARDED_BATCH_COLUMNS.map(([key]) => values[key] ?? null);
  const sql = `INSERT INTO batches (${columns})
    SELECT ${placeholders}
    WHERE ${guards.join(" AND ")}`;
  const result = await db.$client
    .prepare(sql)
    .bind(...values_, ...guardBindings)
    .run();
  return { inserted: Number(result.meta?.changes ?? 0) > 0 };
}

export interface AdvanceBatchStageInput {
  batchId: string;
  userId: string;
  /** Stage the caller observed; the UPDATE only wins if the row still has it. */
  fromStage: string;
  toStage: string;
  toStatus: string;
  now: number;
}

/**
 * Status-and-stage-guarded stage transition. Returns false when the batch is no longer
 * active or has already moved on, so a concurrent PATCH can only apply once.
 */
export async function advanceBatchStageIfCurrent(
  db: Db,
  input: AdvanceBatchStageInput,
): Promise<boolean> {
  const result = await db.$client
    .prepare(
      `UPDATE batches
          SET stage = ?, status = ?, stage_changed_at = ?, updated_at = ?
        WHERE id = ? AND user_id = ? AND status = 'active' AND stage = ?`,
    )
    .bind(
      input.toStage,
      input.toStatus,
      input.now,
      input.now,
      input.batchId,
      input.userId,
      input.fromStage,
    )
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

/** Status-guarded cancel: a concurrently cancelled/completed batch is not cancelled twice. */
export async function cancelBatchIfActive(
  db: Db,
  batchId: string,
  userId: string,
  now: number,
): Promise<boolean> {
  const result = await db.$client
    .prepare(
      `UPDATE batches SET status = 'cancelled', updated_at = ?
        WHERE id = ? AND user_id = ? AND status = 'active'`,
    )
    .bind(now, batchId, userId)
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

/* ---------------------------- push subscriptions ---------------------------- */

const PUSH_SUBSCRIPTION_COLUMNS = `id, user_id AS userId, endpoint, p256dh, auth, locale,
  created_at AS createdAt, updated_at AS updatedAt`;

export async function findPushSubscriptionByEndpoint(
  db: Db,
  endpoint: string,
): Promise<PushSubscriptionRow | null> {
  return db.$client
    .prepare(`SELECT ${PUSH_SUBSCRIPTION_COLUMNS} FROM push_subscriptions WHERE endpoint = ? LIMIT 1`)
    .bind(endpoint)
    .first<PushSubscriptionRow>();
}

/**
 * Update a stored subscription only while it still belongs to `userId`. Returns false when
 * the row vanished or was rebound, which the route turns into a re-read (409 on conflict).
 */
export async function updatePushSubscriptionForUser(
  db: Db,
  endpoint: string,
  userId: string,
  keys: { p256dh: string; auth: string; locale: string },
  now: number,
): Promise<boolean> {
  const result = await db.$client
    .prepare(
      `UPDATE push_subscriptions
          SET p256dh = ?, auth = ?, locale = ?, updated_at = ?
        WHERE endpoint = ? AND user_id = ?`,
    )
    .bind(keys.p256dh, keys.auth, keys.locale, now, endpoint, userId)
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

export async function countPushSubscriptions(db: Db, userId: string): Promise<number> {
  const rows = await db
    .select({ value: count() })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));
  return Number(rows[0]?.value ?? 0);
}

export { photoUrlFor, toLogView };
