import type {
  BatchView,
  CropRef,
  DashboardResponse,
  RecentActivity,
  Stage,
  SystemSummary,
  SystemView,
  TaskItem,
  TaskKind,
  ZeroGapItem,
} from "./types.js";
import { daysUntil, taskStateFor, mytDateKey } from "./schedule.js";

export function cropRef(crop: {
  id: string;
  nameEn: string;
  nameMs: string;
  tone: BatchView["crop"]["tone"];
  isPreset: boolean;
}): CropRef {
  return {
    id: crop.id,
    nameEn: crop.nameEn,
    nameMs: crop.nameMs,
    tone: crop.tone,
    isPreset: crop.isPreset,
  };
}

export function systemSummary(system: {
  id: string;
  name: string;
  method: SystemSummary["method"];
  totalSlots: number;
}): SystemSummary {
  return { id: system.id, name: system.name, method: system.method, totalSlots: system.totalSlots };
}

const TASK_ORDER: Record<TaskKind, number> = { germinate: 0, ab_topup: 1, harvest: 2 };

function makeTask(
  batch: BatchView,
  kind: TaskKind,
  dueAt: number,
  now: number,
): TaskItem {
  return {
    id: `${kind}:${batch.id}`,
    kind,
    state: taskStateFor(dueAt, now),
    batchId: batch.id,
    systemId: batch.system.id,
    systemName: batch.system.name,
    crop: cropRef(batch.crop),
    dueAt,
    daysDelta: daysUntil(dueAt, now),
    slotsUsed: batch.slotsUsed,
  };
}

/**
 * Today's actions. Only due-today or overdue items are returned; overdue sorts first,
 * then by due date, then by kind (germinate → AB → harvest) so the order is deterministic.
 */
export function deriveTasks(batches: BatchView[], now: number): TaskItem[] {
  const tasks: TaskItem[] = [];
  for (const batch of batches) {
    if (batch.status !== "active") continue;

    if (batch.nextGerminateAt !== null && batch.childBatchId === null) {
      const state = taskStateFor(batch.nextGerminateAt, now);
      if (state !== "ok") tasks.push(makeTask(batch, "germinate", batch.nextGerminateAt, now));
    }

    if (batch.nextAbDueAt !== null) {
      const state = taskStateFor(batch.nextAbDueAt, now);
      if (state !== "ok") tasks.push(makeTask(batch, "ab_topup", batch.nextAbDueAt, now));
    }

    const harvestState = taskStateFor(batch.expectedHarvestAt, now);
    if (harvestState !== "ok" || batch.stage === "ready_to_harvest") {
      tasks.push(makeTask(batch, "harvest", batch.expectedHarvestAt, now));
    }
  }

  return tasks.sort((a, b) => {
    if (a.state !== b.state) return a.state === "overdue" ? -1 : 1;
    if (a.dueAt !== b.dueAt) return a.dueAt - b.dueAt;
    return TASK_ORDER[a.kind] - TASK_ORDER[b.kind];
  });
}

/**
 * Succession chains that need a nursery batch. Upcoming germinations stay visible in the
 * Zero-Gap hero; `dueNow` is true once the germination date has arrived.
 */
export function deriveZeroGap(batches: BatchView[], now: number): ZeroGapItem[] {
  const items: ZeroGapItem[] = [];
  for (const batch of batches) {
    if (batch.status !== "active") continue;
    if (batch.nextGerminateAt === null || batch.childBatchId !== null) continue;

    const daysRemaining = daysUntil(batch.nextGerminateAt, now);
    items.push({
      batchId: batch.id,
      systemId: batch.system.id,
      systemName: batch.system.name,
      crop: cropRef(batch.crop),
      nextCrop: batch.nextCrop ? cropRef(batch.nextCrop) : null,
      previousCrop: cropRef(batch.crop),
      harvestAt: batch.expectedHarvestAt,
      nextGerminateAt: batch.nextGerminateAt,
      daysRemaining,
      dueNow: daysRemaining <= 0,
    });
  }
  return items.sort((a, b) => a.nextGerminateAt - b.nextGerminateAt);
}

/**
 * Active batches that occupy their system's growing slots. A succession child starts
 * in a nursery tray and takes over its parent's slots only once the parent is no longer
 * active, so the overlap phase does not count the same slots twice.
 */
export function slotOccupyingBatches<
  T extends Pick<BatchView, "id" | "status" | "parentBatchId">,
>(batches: readonly T[]): T[] {
  const activeIds = new Set<string>();
  for (const batch of batches) {
    if (batch.status === "active") activeIds.add(batch.id);
  }
  return batches.filter(
    (batch) =>
      batch.status === "active" &&
      (batch.parentBatchId === null || !activeIds.has(batch.parentBatchId)),
  );
}

export function deriveSystemViews(
  systems: { id: string; userId: string; name: string; method: SystemSummary["method"]; totalSlots: number; defaultAbIntervalDays: number; createdAt: number }[],
  batches: BatchView[],
): SystemView[] {
  const occupying = slotOccupyingBatches(batches);
  return systems.map((system) => {
    const active = batches.filter((b) => b.systemId === system.id && b.status === "active");
    const slotsUsed = occupying
      .filter((b) => b.systemId === system.id)
      .reduce((sum, b) => sum + b.slotsUsed, 0);
    let nextDueAt: number | null = null;
    for (const batch of active) {
      for (const due of [batch.nextAbDueAt, batch.expectedHarvestAt]) {
        if (due !== null && (nextDueAt === null || due < nextDueAt)) nextDueAt = due;
      }
    }
    return {
      ...system,
      slotsUsed,
      activeBatchCount: active.length,
      nextDueAt,
    };
  });
}

export function deriveStats(
  batches: BatchView[],
  systems: SystemView[],
  tasks: TaskItem[],
  now: number,
): DashboardResponse["stats"] {
  const active = batches.filter((b) => b.status === "active");
  return {
    activeBatches: active.length,
    totalSlots: systems.reduce((sum, s) => sum + s.totalSlots, 0),
    usedSlots: systems.reduce((sum, s) => sum + s.slotsUsed, 0),
    readyToHarvest: active.filter(
      (b) => b.stage === "ready_to_harvest" || taskStateFor(b.expectedHarvestAt, now) !== "ok",
    ).length,
    dueToday: tasks.length,
  };
}

/** Recent activity is grouped server-side; the dashboard takes the newest three. */
export function deriveRecentActivity(
  logs: {
    id: string;
    batchId: string;
    logType: RecentActivity["logType"];
    note: string | null;
    aiHealthStatus: RecentActivity["aiHealthStatus"];
    createdAt: number;
    crop: CropRef;
    systemName: string;
  }[],
  limit = 3,
): RecentActivity[] {
  return [...logs].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}

/** The stage the calendar implies for a given day — a hint, never auto-applied. */
export function suggestedStageForDates(
  batch: Pick<BatchView, "startedAt" | "expectedHarvestAt">,
  crop: Pick<BatchView["crop"], "germinationDays" | "seedlingDays">,
  now: number,
): Stage {
  if (now >= batch.expectedHarvestAt) return "ready_to_harvest";
  const elapsed = Math.max(0, Math.floor((now - batch.startedAt) / 86_400_000));
  if (elapsed < crop.germinationDays) return "germination";
  if (elapsed < crop.germinationDays + crop.seedlingDays) return "seedling";
  return "vegetative";
}

export function todayKey(now: number): string {
  return mytDateKey(now);
}
