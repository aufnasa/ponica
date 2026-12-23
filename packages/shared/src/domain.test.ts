import { describe, expect, it } from "vitest";
import { buildAiPrompt, findFirstJsonObject, parseAiScanResult } from "./ai.js";
import { CROP_PRESETS, METHOD_PRESETS, STAGE_META, STAGE_ORDER } from "./presets.js";
import { computeBatchDates, startOfMytDay, DAY_MS } from "./schedule.js";
import { deriveStats, deriveSystemViews, deriveTasks, deriveZeroGap } from "./tasks.js";
import type { BatchView, Crop, HydroSystem, Tone } from "./types.js";
import { compareVersions, isNewerVersion } from "./version.js";

const now = Date.parse("2026-12-06T10:00:00+08:00");
const day = (n: number) => startOfMytDay(now) + n * DAY_MS;

function crop(overrides: Partial<Crop> & { id: string }): Crop {
  return {
    userId: null,
    nameEn: "Water Spinach",
    nameMs: "Kangkung",
    isPreset: true,
    germinationDays: 2,
    seedlingDays: 5,
    vegetativeDays: 18,
    abIntervalDays: 7,
    notesEn: null,
    notesMs: null,
    tone: "leaf",
    ...overrides,
  };
}

function system(overrides: Partial<HydroSystem> & { id: string }): HydroSystem {
  return {
    userId: "user-1",
    name: "Sistem Balkoni",
    method: "kratky",
    totalSlots: 6,
    defaultAbIntervalDays: 7,
    createdAt: now,
    ...overrides,
  };
}

function batch(overrides: Partial<BatchView> & { id: string }): BatchView {
  const cropView = overrides.crop ?? crop({ id: "kangkung" });
  const systemView = overrides.system ?? {
    id: "sys-1",
    name: "Sistem Balkoni",
    method: "kratky" as const,
    totalSlots: 6,
  };
  return {
    userId: "user-1",
    systemId: systemView.id,
    cropId: cropView.id,
    nextCropId: null,
    slotsUsed: 2,
    stage: "vegetative",
    startedAt: day(-10),
    transplantedAt: null,
    stageChangedAt: day(-3),
    expectedHarvestAt: day(15),
    nextGerminateAt: null,
    nextAbDueAt: null,
    parentBatchId: null,
    status: "active",
    createdAt: day(-10),
    crop: cropView,
    system: systemView,
    nextCrop: null,
    childBatchId: null,
    parentCrop: null,
    ...overrides,
  };
}

describe("crop presets", () => {
  it("matches the technical spec table exactly", () => {
    const totals = CROP_PRESETS.map((c) => `${c.id}:${c.germinationDays}/${c.seedlingDays}/${c.vegetativeDays}/${c.abIntervalDays}`);
    expect(totals).toEqual([
      "kangkung:2/5/18/7",
      "sawi:3/7/20/7",
      "pak-choy:3/7/25/7",
      "lettuce:3/10/27/7",
      "bayam:3/7/20/7",
      "pudina:7/10/25/10",
    ]);
  });

  it("has all four methods with beginner guidance in both languages", () => {
    expect(Object.keys(METHOD_PRESETS).sort()).toEqual(["dwc", "kratky", "nft", "wick"]);
    for (const method of Object.values(METHOD_PRESETS)) {
      expect(method.guidanceEn.length).toBeGreaterThan(40);
      expect(method.guidanceMs.length).toBeGreaterThan(40);
      expect(method.checksEn.length).toBeGreaterThanOrEqual(3);
      expect(method.checksMs.length).toBe(method.checksEn.length);
    }
  });

  it("names every stage in both languages in order", () => {
    expect(Object.keys(STAGE_META).sort()).toEqual([...STAGE_ORDER].sort());
    for (const stage of STAGE_ORDER) {
      expect(STAGE_META[stage].labelEn.length).toBeGreaterThan(2);
      expect(STAGE_META[stage].labelMs.length).toBeGreaterThan(2);
    }
  });
});

describe("deriveTasks", () => {
  it("returns nothing for a quiet day", () => {
    const tasks = deriveTasks([batch({ id: "b1", nextAbDueAt: day(3), expectedHarvestAt: day(10) })], now);
    expect(tasks).toEqual([]);
  });

  it("collects due and overdue items with overdue first", () => {
    const batches = [
      batch({ id: "b1", nextAbDueAt: day(0) }),
      batch({ id: "b2", expectedHarvestAt: day(-2), nextCrop: null }),
      batch({ id: "b3", nextGerminateAt: day(-1), nextCrop: crop({ id: "sawi", nameEn: "Mustard Greens", nameMs: "Sawi" }) }),
    ];
    const tasks = deriveTasks(batches, now);
    expect(tasks.map((t) => `${t.kind}:${t.state}`)).toEqual([
      "harvest:overdue",
      "germinate:overdue",
      "ab_topup:due",
    ]);
    expect(tasks[1]?.daysDelta).toBe(-1);
    expect(tasks[2]?.state).toBe("due");
  });

  it("does not ask for another nursery batch once a child exists", () => {
    const tasks = deriveTasks(
      [batch({ id: "b1", nextGerminateAt: day(-3), childBatchId: "b-child" })],
      now,
    );
    expect(tasks).toEqual([]);
  });

  it("surfaces a ready-to-harvest batch even before its estimated date", () => {
    const tasks = deriveTasks([batch({ id: "b1", stage: "ready_to_harvest", expectedHarvestAt: day(4) })], now);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.kind).toBe("harvest");
  });

  it("ignores completed and cancelled batches", () => {
    const tasks = deriveTasks(
      [
        batch({ id: "done", status: "completed", expectedHarvestAt: day(-3) }),
        batch({ id: "cancelled", status: "cancelled", expectedHarvestAt: day(-3) }),
      ],
      now,
    );
    expect(tasks).toEqual([]);
  });
});

describe("deriveZeroGap", () => {
  it("lists upcoming succession starts with real dates", () => {
    const b = batch({
      id: "b1",
      nextGerminateAt: day(5),
      expectedHarvestAt: day(15),
      nextCrop: crop({ id: "sawi", nameEn: "Mustard Greens", nameMs: "Sawi" }),
    });
    const [item] = deriveZeroGap([b], now);
    expect(item?.daysRemaining).toBe(5);
    expect(item?.dueNow).toBe(false);
    expect(item?.nextCrop?.nameMs).toBe("Sawi");
  });

  it("marks a germination date that has arrived as due now", () => {
    const [item] = deriveZeroGap([batch({ id: "b1", nextGerminateAt: day(-1), childBatchId: null })], now);
    expect(item?.dueNow).toBe(true);
    expect(item?.daysRemaining).toBe(-1);
  });

  it("sorts by nearest germination date", () => {
    const items = deriveZeroGap(
      [
        batch({ id: "late", nextGerminateAt: day(9) }),
        batch({ id: "soon", nextGerminateAt: day(2) }),
      ],
      now,
    );
    expect(items.map((i) => i.batchId)).toEqual(["soon", "late"]);
  });
});

describe("system views and stats", () => {
  it("sums slots per system and finds the next due date", () => {
    const systems = [system({ id: "sys-1" })];
    const batches = [
      batch({ id: "b1", slotsUsed: 2, nextAbDueAt: day(3), expectedHarvestAt: day(20) }),
      batch({ id: "b2", slotsUsed: 1, nextAbDueAt: day(1), expectedHarvestAt: day(12) }),
    ];
    const [view] = deriveSystemViews(systems, batches);
    expect(view?.slotsUsed).toBe(3);
    expect(view?.activeBatchCount).toBe(2);
    expect(view?.nextDueAt).toBe(day(1));
    const stats = deriveStats(batches, view ? [view] : [], deriveTasks(batches, now), now);
    expect(stats.totalSlots).toBe(6);
    expect(stats.usedSlots).toBe(3);
    expect(stats.activeBatches).toBe(2);
  });

  it("does not double-count a nursery child while its parent is active", () => {
    const systems = [system({ id: "sys-1", totalSlots: 3 })];
    const parent = batch({ id: "parent", slotsUsed: 3, childBatchId: "child" });
    const child = batch({
      id: "child",
      slotsUsed: 3,
      parentBatchId: "parent",
      stage: "germination",
      startedAt: day(0),
      expectedHarvestAt: day(7),
    });

    // Overlap: the parent still holds the slots; the nursery child waits in the tray.
    const [overlap] = deriveSystemViews(systems, [parent, child]);
    expect(overlap?.slotsUsed).toBe(3);
    expect(overlap?.activeBatchCount).toBe(2);

    // Once the parent is harvested the child takes the same slots over.
    const [handover] = deriveSystemViews(systems, [{ ...parent, status: "completed" }, child]);
    expect(handover?.slotsUsed).toBe(3);
    expect(handover?.activeBatchCount).toBe(1);
  });
});

describe("AI result parsing", () => {
  const valid = {
    health_status: "healthy",
    estimated_stage: "vegetative",
    issues_detected: [],
    recommended_action: "Top up AB solution and keep the air gap.",
    summary: "Plant looks healthy.",
  };

  it("accepts strict JSON with fences and leading prose", () => {
    const fenced = "Here is the result:\n```json\n" + JSON.stringify(valid) + "\n```";
    expect(parseAiScanResult(fenced)).toEqual(valid);
    expect(parseAiScanResult({ response: JSON.stringify(valid) })).toEqual(valid);
    expect(parseAiScanResult({ choices: [{ message: { content: JSON.stringify(valid) } }] })).toEqual(valid);
    expect(
      parseAiScanResult({
        choices: [{ message: { content: [{ type: "text", text: JSON.stringify(valid) }] } }],
      }),
    ).toEqual(valid);
  });

  it("rejects missing keys and invalid enums instead of guessing", () => {
    expect(parseAiScanResult("{not json}")).toBeNull();
    expect(parseAiScanResult(JSON.stringify({ ...valid, health_status: "orangish" }))).toBeNull();
    expect(parseAiScanResult(JSON.stringify({ ...valid, issues_detected: "yellowing" }))).toBeNull();
  });

  it("extracts the first balanced object only", () => {
    expect(findFirstJsonObject('prefix {"a":{"b":1}} suffix')).toBe('{"a":{"b":1}}');
  });

  it("asks for the JSON contract in the active language", () => {
    expect(buildAiPrompt("ms")).toContain("Bahasa Melayu");
    expect(buildAiPrompt("en")).toContain("English");
    expect(buildAiPrompt("en")).toContain('"health_status"');
  });
});

describe("version comparison", () => {
  it("compares release tags", () => {
    expect(isNewerVersion("v1.2.0", "1.1.9")).toBe(true);
    expect(isNewerVersion("1.2.0", "1.2.0")).toBe(false);
    expect(isNewerVersion("1.2.0-beta.1", "1.2.0")).toBe(false);
    expect(isNewerVersion("1.2.0", "1.2.0-beta.1")).toBe(true);
    expect(compareVersions("2.0.0", "1.9.9")).toBeGreaterThan(0);
  });
});
