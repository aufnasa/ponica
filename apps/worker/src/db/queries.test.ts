import { describe, expect, it, vi } from "vitest";
import type { Db } from "./context.js";
import {
  D1_MAX_BOUND_PARAMS,
  R2_DELETE_CHUNK_SIZE,
  advanceBatchStageIfCurrent,
  cancelBatchIfActive,
  chunkValues,
  deleteBatchLog,
  deleteAccountCascade,
  deletePhotoPrefixesBestEffort,
  deleteR2Prefix,
  deleteSubscriptionsByIds,
  deleteSystemCascade,
  findPushSubscriptionByEndpoint,
  hydrateBatchViews,
  insertBatchGuarded,
  insertLogIfAbsent,
  isUniqueConstraintError,
  loadSubscriptionsForUsers,
  updatePushSubscriptionForUser,
} from "./queries.js";
import {
  batches,
  crops,
  hydroSystems,
  type BatchLogRow,
  type BatchRow,
  type CropRow,
  type HydroSystemRow,
  type NewBatchRow,
} from "./schema.js";

/* --------------------------------- fakes --------------------------------- */

class RecordingD1 {
  calls: Array<{ method: "run" | "first"; sql: string; params: unknown[] }> = [];
  runQueue: Array<{ meta: { changes: number } } | Error> = [];
  firstQueue: unknown[] = [];

  prepare(sql: string) {
    const self = this;
    return {
      bind: (...params: unknown[]) => ({
        async run() {
          self.calls.push({ method: "run", sql, params });
          const next = self.runQueue.shift();
          if (next instanceof Error) throw next;
          return next ?? { meta: { changes: 1 } };
        },
        async first() {
          self.calls.push({ method: "first", sql, params });
          return self.firstQueue.shift() ?? null;
        },
      }),
    };
  }
}

function dbWithClient(client: RecordingD1): Db {
  return { $client: client } as unknown as Db;
}

/** Fake drizzle `delete(...).where(...)` chain that records one call per chunk. */
function chunkRecordingDeleteDb() {
  let whereCalls = 0;
  const db = {
    delete: () => ({
      where: async () => {
        whereCalls += 1;
      },
    }),
  } as unknown as Db;
  return {
    db,
    get whereCalls() {
      return whereCalls;
    },
  };
}

const makeSystem = (index: number): HydroSystemRow => ({
  id: `system-${index}`,
  userId: "user-1",
  name: `System ${index}`,
  method: "kratky",
  totalSlots: 4,
  defaultAbIntervalDays: 7,
  createdAt: index,
});

const makeCrop = (): CropRow => ({
  id: "crop-1",
  userId: null,
  nameEn: "Lettuce",
  nameMs: "Salad",
  isPreset: true,
  germinationDays: 3,
  seedlingDays: 7,
  vegetativeDays: 14,
  abIntervalDays: 7,
  notesEn: null,
  notesMs: null,
  tone: "leaf",
  createdAt: 0,
});

const makeBatch = (index: number, overrides: Partial<BatchRow> = {}): BatchRow => ({
  id: `batch-${index}`,
  userId: "user-1",
  systemId: `system-${index}`,
  cropId: "crop-1",
  nextCropId: null,
  slotsUsed: 1,
  stage: "germination",
  status: "active",
  startedAt: 0,
  transplantedAt: null,
  stageChangedAt: 0,
  expectedHarvestAt: 1_000,
  nextGerminateAt: null,
  nextAbDueAt: null,
  parentBatchId: null,
  createdAt: index,
  updatedAt: index,
  ...overrides,
});

const makeNewBatch = (overrides: Partial<NewBatchRow> = {}): NewBatchRow => ({
  id: "batch-new",
  userId: "user-1",
  systemId: "system-1",
  cropId: "crop-1",
  nextCropId: null,
  slotsUsed: 2,
  stage: "germination",
  status: "active",
  startedAt: 10,
  transplantedAt: null,
  stageChangedAt: 10,
  expectedHarvestAt: 1_000,
  nextGerminateAt: null,
  nextAbDueAt: null,
  parentBatchId: null,
  createdAt: 10,
  updatedAt: 10,
  ...overrides,
});

/** Fake drizzle `select().from(table).where(...)` chain used by the hydration queries. */
function hydrationFakeDb(rowSets: {
  systems: HydroSystemRow[];
  crops: CropRow[];
  children: Array<{ id: string; parentBatchId: string | null }>;
  parents: BatchRow[];
}) {
  const calls = { systems: 0, crops: 0, children: 0, parents: 0 };
  const db = {
    select: (selection?: unknown) => ({
      from: (table: unknown) => ({
        where: async () => {
          if (table === hydroSystems) {
            calls.systems += 1;
            return rowSets.systems;
          }
          if (table === crops) {
            calls.crops += 1;
            return rowSets.crops;
          }
          if (table === batches) {
            if (selection && typeof selection === "object") {
              calls.children += 1;
              return rowSets.children;
            }
            calls.parents += 1;
            return rowSets.parents;
          }
          return [];
        },
      }),
    }),
  } as unknown as Db;
  return { db, calls };
}

class FakeR2 {
  objects: string[];
  pageSize: number;
  failDelete = false;
  listCalls: Array<{ prefix: string; limit?: number; cursor?: string }> = [];
  deleteCalls: string[][] = [];

  constructor(objects: string[], pageSize = 3) {
    this.objects = [...objects];
    this.pageSize = pageSize;
  }

  async list(options: { prefix: string; limit?: number; cursor?: string }) {
    this.listCalls.push(options);
    const matching = this.objects.filter((key) => key.startsWith(options.prefix)).sort();
    // R2 cursors are key-based, so deleting already-returned keys must not shift the page.
    const remaining = options.cursor
      ? matching.filter((key) => key > options.cursor!)
      : matching;
    const page = remaining.slice(0, this.pageSize);
    const truncated = remaining.length > page.length;
    const cursor = page[page.length - 1];
    return {
      objects: page.map((key) => ({ key })),
      truncated,
      ...(truncated && cursor ? { cursor } : {}),
    };
  }

  async delete(keys: string[]) {
    if (this.failDelete) throw new Error("r2 is down");
    this.deleteCalls.push([...keys]);
    this.objects = this.objects.filter((key) => !keys.includes(key));
  }
}

const r2 = (fake: FakeR2): R2Bucket => fake as unknown as R2Bucket;

/* -------------------------------- chunking -------------------------------- */

describe("chunkValues (D1 bound-parameter ceiling)", () => {
  it("splits row-derived id lists at 90 values and preserves order", () => {
    const values = Array.from({ length: 200 }, (_, index) => `id-${index}`);
    const chunks = chunkValues(values);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(D1_MAX_BOUND_PARAMS);
    expect(chunks[1]).toHaveLength(D1_MAX_BOUND_PARAMS);
    expect(chunks[2]).toHaveLength(20);
    expect(chunks.flat()).toEqual(values);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
  });

  it("handles empty input and rejects a non-positive size", () => {
    expect(chunkValues([])).toEqual([]);
    expect(chunkValues(["a"], 90)).toEqual([["a"]]);
    expect(() => chunkValues(["a"], 0)).toThrow();
  });
});

describe("hydrateBatchViews chunking", () => {
  it("issues one query per chunk for system ids and parent lookups", async () => {
    const rows = Array.from({ length: 200 }, (_, index) => makeBatch(index));
    const systems = rows.map((row) => makeSystem(Number(row.systemId.split("-")[1])));
    const { db, calls } = hydrationFakeDb({
      systems,
      crops: [makeCrop()],
      children: [],
      parents: [],
    });

    const views = await hydrateBatchViews(db, "user-1", rows);

    expect(views).toHaveLength(200);
    // 200 unique system ids / 90 per statement = 3; 200 batch ids / 90 = 3.
    expect(calls.systems).toBe(3);
    expect(calls.children).toBe(3);
    expect(calls.parents).toBe(0);
    expect(calls.crops).toBe(1);
  });

  it("chunks the parent-id lookup too", async () => {
    const rows = Array.from({ length: 120 }, (_, index) =>
      makeBatch(index, { id: `child-${index}`, parentBatchId: `parent-${index}` }),
    );
    const systems = rows.map((row) => makeSystem(Number(row.systemId.split("-")[1])));
    const parents = Array.from({ length: 120 }, (_, index) => makeBatch(1_000 + index, { id: `parent-${index}` }));
    const { db, calls } = hydrationFakeDb({
      systems,
      crops: [makeCrop()],
      children: [],
      parents,
    });

    const views = await hydrateBatchViews(db, "user-1", rows);
    expect(views).toHaveLength(120);
    expect(calls.parents).toBe(2); // 120 parents / 90
  });
});

describe("chunked deletes / lookups", () => {
  it("deletes subscriptions in chunks of at most 90 ids", async () => {
    const recorder = chunkRecordingDeleteDb();
    const ids = Array.from({ length: 200 }, (_, index) => `sub-${index}`);
    await deleteSubscriptionsByIds(recorder.db, ids);
    expect(recorder.whereCalls).toBe(3);
    await deleteSubscriptionsByIds(recorder.db, []);
    expect(recorder.whereCalls).toBe(3);
  });

  it("loads subscriptions for users in chunks", async () => {
    let whereCalls = 0;
    const db = {
      select: () => ({
        from: () => ({
          where: async () => {
            whereCalls += 1;
            return [];
          },
        }),
      }),
    } as unknown as Db;
    const userIds = Array.from({ length: 200 }, (_, index) => `user-${index}`);
    await loadSubscriptionsForUsers(db, userIds);
    expect(whereCalls).toBe(3);
    await loadSubscriptionsForUsers(db, []);
    expect(whereCalls).toBe(3);
  });
});

/* ----------------------------- insertLogIfAbsent ----------------------------- */

const storedLog = (): BatchLogRow => ({
  id: "log-1",
  batchId: "batch-1",
  userId: "user-1",
  logType: "note",
  note: "hello",
  photoR2Key: null,
  aiHealthStatus: null,
  aiRawJson: null,
  amountMl: null,
  createdAt: 123,
});

describe("insertLogIfAbsent scoped read-back", () => {
  it("writes the log and reads it back scoped by id, user id and batch id", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 1 } });
    client.firstQueue.push(storedLog());
    const result = await insertLogIfAbsent(dbWithClient(client), {
      id: "log-1",
      batchId: "batch-1",
      userId: "user-1",
      logType: "note",
      createdAt: 123,
    });

    expect(result.inserted).toBe(true);
    expect(result.row.id).toBe("log-1");
    expect(client.calls).toHaveLength(2);
    const insert = client.calls[0]!;
    expect(insert.method).toBe("run");
    expect(insert.sql).toContain("INSERT OR IGNORE INTO batch_logs");

    const readBack = client.calls[1]!;
    expect(readBack.method).toBe("first");
    expect(readBack.sql).toContain("user_id = ?");
    expect(readBack.sql).toContain("batch_id = ?");
    expect(readBack.params).toEqual(["log-1", "user-1", "batch-1"]);
  });

  it("returns the stored row when a replay hits the existing id", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 0 } });
    client.firstQueue.push(storedLog());
    const result = await insertLogIfAbsent(dbWithClient(client), {
      id: "log-1",
      batchId: "batch-1",
      userId: "user-1",
      logType: "note",
      createdAt: 123,
    });
    expect(result.inserted).toBe(false);
    expect(result.row.id).toBe("log-1");
  });

  it("fails closed when the row is not visible for this user/batch (IDOR guard)", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 0 } });
    // The scoped SELECT returns nothing: the id exists for a different household.
    client.firstQueue.push(null);
    await expect(
      insertLogIfAbsent(dbWithClient(client), {
        id: "log-2",
        batchId: "batch-1",
        userId: "user-1",
        logType: "note",
        createdAt: 123,
      }),
    ).rejects.toThrow(/Failed to read back log/);
    expect(client.calls[1]!.params).toEqual(["log-2", "user-1", "batch-1"]);
  });
});

describe("deleteBatchLog (log-only deletion, scoped read)", () => {
  it("deletes with the household/batch/log scope and returns the photo key to purge", async () => {
    const client = new RecordingD1();
    client.firstQueue.push({ id: "log-1", photoR2Key: "photos/user-1/batch-1/1.webp" });
    const deleted = await deleteBatchLog(dbWithClient(client), "user-1", "batch-1", "log-1");

    expect(deleted).toEqual({ id: "log-1", photoR2Key: "photos/user-1/batch-1/1.webp" });
    expect(client.calls).toHaveLength(2);
    const select = client.calls[0]!;
    expect(select.method).toBe("first");
    expect(select.sql).toContain("FROM batch_logs");
    expect(select.sql).toContain("batch_id = ?");
    expect(select.sql).toContain("user_id = ?");
    expect(select.params).toEqual(["log-1", "batch-1", "user-1"]);

    const remove = client.calls[1]!;
    expect(remove.method).toBe("run");
    expect(remove.sql).toContain("DELETE FROM batch_logs");
    expect(remove.params).toEqual(["log-1", "batch-1", "user-1"]);
  });

  it("returns null and does not delete when the log is outside this household/batch", async () => {
    const client = new RecordingD1();
    client.firstQueue.push(null);
    const deleted = await deleteBatchLog(dbWithClient(client), "user-1", "batch-1", "log-9");
    expect(deleted).toBeNull();
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.method).toBe("first");
  });
});

/* -------------------------- guarded batch lifecycle -------------------------- */

describe("insertBatchGuarded (atomic capacity + parent guards)", () => {
  it("uses a single conditional INSERT ... SELECT for the capacity check", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 1 } });
    const result = await insertBatchGuarded(dbWithClient(client), makeNewBatch());

    expect(result.inserted).toBe(true);
    const { sql, params } = client.calls[0]!;
    expect(sql).toContain("INSERT INTO batches");
    expect(sql).toContain("SELECT");
    expect(sql).toContain("COALESCE(SUM(b.slots_used), 0)");
    expect(sql).toContain("total_slots");
    expect(sql).toContain("p.status = 'active'");
    // 17 value placeholders + 3 capacity guard bindings.
    expect(params).toHaveLength(17 + 3);
    expect(params[17]).toBe("system-1");
    expect(params[18]).toBe(2);
    expect(params[19]).toBe("system-1");
    expect(sql).not.toContain("NOT EXISTS (SELECT 1 FROM batches WHERE parent_batch_id");
    expect(sql).not.toContain("b.id <> ?");
  });

  it("adds the active-parent and one-child-per-parent predicates for successions", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 1 } });
    const result = await insertBatchGuarded(
      dbWithClient(client),
      makeNewBatch({ parentBatchId: "parent-1" }),
      { requireActiveParent: true, enforceParentChildUnique: true },
    );
    expect(result.inserted).toBe(true);
    const { sql, params } = client.calls[0]!;
    expect(sql).toContain("EXISTS (SELECT 1 FROM batches WHERE id = ? AND status = 'active')");
    expect(sql).toContain("NOT EXISTS (SELECT 1 FROM batches WHERE parent_batch_id = ?)");
    // The parent's own slots are excluded from occupancy because the child takes them over.
    expect(sql).toContain("AND b.id <> ?");
    expect(params).toHaveLength(17 + 4 + 2);
    expect(params[17]).toBe("system-1");
    expect(params[18]).toBe("parent-1");
    expect(params[19]).toBe(2);
    expect(params[20]).toBe("system-1");
    expect(params.slice(-2)).toEqual(["parent-1", "parent-1"]);
  });

  it("reports a rejected guard as not inserted (route maps it to 409)", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 0 } });
    await expect(insertBatchGuarded(dbWithClient(client), makeNewBatch())).resolves.toEqual({
      inserted: false,
    });
  });

  it("requires a parent id when a parent guard is requested", async () => {
    const client = new RecordingD1();
    await expect(
      insertBatchGuarded(dbWithClient(client), makeNewBatch(), { requireActiveParent: true }),
    ).rejects.toThrow(/parent batch id/);
    expect(client.calls).toHaveLength(0);
  });

  it("classifies unique-index violations for the 409 mapping", () => {
    expect(isUniqueConstraintError(new Error("D1_ERROR: UNIQUE constraint failed: batches.id"))).toBe(true);
    expect(isUniqueConstraintError(new Error("D1_ERROR: no such table"))).toBe(false);
    expect(isUniqueConstraintError("UNIQUE constraint failed: x")).toBe(false);
  });
});

describe("status-guarded transitions", () => {
  it("advances stage only from the observed active stage", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 1 } });
    const advanced = await advanceBatchStageIfCurrent(dbWithClient(client), {
      batchId: "batch-1",
      userId: "user-1",
      fromStage: "germination",
      toStage: "seedling",
      toStatus: "active",
      now: 500,
    });
    expect(advanced).toBe(true);
    const { sql, params } = client.calls[0]!;
    expect(sql).toContain("status = 'active'");
    expect(sql).toContain("AND stage = ?");
    expect(params).toEqual(["seedling", "active", 500, 500, "batch-1", "user-1", "germination"]);
  });

  it("returns false when the stage/cancel transition no longer applies", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 0 } });
    await expect(
      advanceBatchStageIfCurrent(dbWithClient(client), {
        batchId: "batch-1",
        userId: "user-1",
        fromStage: "germination",
        toStage: "seedling",
        toStatus: "active",
        now: 500,
      }),
    ).resolves.toBe(false);

    const cancelClient = new RecordingD1();
    cancelClient.runQueue.push({ meta: { changes: 0 } });
    await expect(cancelBatchIfActive(dbWithClient(cancelClient), "batch-1", "user-1", 600)).resolves.toBe(
      false,
    );
    expect(cancelClient.calls[0]!.sql).toContain("status = 'active'");
    expect(cancelClient.calls[0]!.params).toEqual([600, "batch-1", "user-1"]);
  });
});

/* ---------------------------- push rebind helpers ---------------------------- */

describe("push subscription rebind helpers", () => {
  const storedSubscription = {
    id: "sub-1",
    userId: "user-1",
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    p256dh: "old-key",
    auth: "old-auth",
    locale: "ms",
    createdAt: 1,
    updatedAt: 1,
  };

  it("looks an endpoint up so the route can decide insert/update/conflict", async () => {
    const client = new RecordingD1();
    client.firstQueue.push(storedSubscription);
    const row = await findPushSubscriptionByEndpoint(dbWithClient(client), storedSubscription.endpoint);
    expect(row).toEqual(storedSubscription);
    expect(client.calls[0]!.method).toBe("first");
    expect(client.calls[0]!.sql).toContain("FROM push_subscriptions WHERE endpoint = ?");
    expect(client.calls[0]!.params).toEqual([storedSubscription.endpoint]);
  });

  it("updates a row only while it still belongs to the caller", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 1 } });
    const updated = await updatePushSubscriptionForUser(
      dbWithClient(client),
      storedSubscription.endpoint,
      "user-1",
      { p256dh: "new-key", auth: "new-auth", locale: "en" },
      500,
    );
    expect(updated).toBe(true);
    const { sql, params } = client.calls[0]!;
    expect(sql).toContain("WHERE endpoint = ? AND user_id = ?");
    expect(params).toEqual([
      "new-key",
      "new-auth",
      "en",
      500,
      storedSubscription.endpoint,
      "user-1",
    ]);
  });

  it("reports a lost rebind race (no row moved, changes = 0)", async () => {
    const client = new RecordingD1();
    client.runQueue.push({ meta: { changes: 0 } });
    await expect(
      updatePushSubscriptionForUser(
        dbWithClient(client),
        storedSubscription.endpoint,
        "user-1",
        { p256dh: "k", auth: "a", locale: "ms" },
        500,
      ),
    ).resolves.toBe(false);
  });
});

/* ------------------------------- R2 lifecycle ------------------------------- */

describe("R2 photo lifecycle", () => {
  it("walks list pages and deletes keys in bounded chunks", async () => {
    const keys = Array.from({ length: 7 }, (_, index) => `photos/user-1/batch-1/${index}.jpg`);
    const bucket = new FakeR2([...keys, "photos/user-1/batch-2/keep.jpg"], 3);

    const deleted = await deleteR2Prefix(r2(bucket), "photos/user-1/batch-1/");

    expect(deleted).toBe(7);
    expect(bucket.listCalls.map((call) => call.prefix)).toEqual([
      "photos/user-1/batch-1/",
      "photos/user-1/batch-1/",
      "photos/user-1/batch-1/",
    ]);
    expect(bucket.deleteCalls.map((chunk) => chunk.length)).toEqual([3, 3, 1]);
    for (const chunk of bucket.deleteCalls) {
      expect(chunk.length).toBeLessThanOrEqual(R2_DELETE_CHUNK_SIZE);
    }
    expect(bucket.objects).toEqual(["photos/user-1/batch-2/keep.jpg"]);
  });

  it("logs and continues when a photo purge fails (non-fatal cascade behaviour)", async () => {
    const bucket = new FakeR2(["photos/user-1/batch-1/1.jpg"], 10);
    bucket.failDelete = true;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        deletePhotoPrefixesBestEffort(r2(bucket), "system delete", ["photos/user-1/batch-1/"]),
      ).resolves.toBeUndefined();
      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(String(consoleError.mock.calls[0]?.[0])).toContain("system delete");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("purges a deleted system's batch photo prefixes after the D1 rows", async () => {
    const client = new RecordingD1();
    const bucket = new FakeR2([
      "photos/user-1/batch-1/1.jpg",
      "photos/user-1/batch-2/2.jpg",
      "photos/user-1/other-batch/3.jpg",
    ]);
    const db = {
      $client: client,
      select: () => ({
        from: () => ({
          where: async () => [
            { id: "batch-1", userId: "user-1" },
            { id: "batch-2", userId: "user-1" },
          ],
        }),
      }),
      delete: () => ({ where: async () => {} }),
    } as unknown as Db;

    await deleteSystemCascade(db, "system-1", r2(bucket));

    expect(bucket.objects).toEqual(["photos/user-1/other-batch/3.jpg"]);
  });

  it("does not fail the system delete when the R2 purge fails", async () => {
    const client = new RecordingD1();
    const bucket = new FakeR2(["photos/user-1/batch-1/1.jpg"], 10);
    bucket.failDelete = true;
    const db = {
      $client: client,
      select: () => ({
        from: () => ({
          where: async () => [{ id: "batch-1", userId: "user-1" }],
        }),
      }),
      delete: () => ({ where: async () => {} }),
    } as unknown as Db;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(deleteSystemCascade(db, "system-1", r2(bucket))).resolves.toBeUndefined();
      expect(consoleError).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("purges every photo under the account prefix on a full account cascade", async () => {
    const client = new RecordingD1();
    const bucket = new FakeR2([
      "photos/user-1/batch-1/1.jpg",
      "photos/user-1/batch-2/2.jpg",
      "photos/user-2/batch-9/9.jpg",
    ]);
    const cascadeDb = {
      $client: client,
      delete: () => ({ where: async () => {} }),
    } as unknown as Db;

    await deleteAccountCascade(cascadeDb, "user-1", r2(bucket));

    expect(bucket.objects).toEqual(["photos/user-2/batch-9/9.jpg"]);
    // sessions/settings/crops/users deletes are all bound to the user id.
    expect(client.calls).toHaveLength(4);
    for (const call of client.calls) expect(call.params).toEqual(["user-1"]);
  });

  it("skips R2 entirely when no photo binding is supplied", async () => {
    const client = new RecordingD1();
    const db = {
      $client: client,
      delete: () => ({ where: async () => {} }),
    } as unknown as Db;
    await deleteAccountCascade(db, "user-1");
    expect(client.calls).toHaveLength(4);
  });
});
