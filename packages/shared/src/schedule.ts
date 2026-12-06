import type { Stage, TaskState } from "./types.js";

/**
 * Calendar / scheduler math. Every "day" in Ponica is a MYT (UTC+8) calendar day.
 * Malaysia has no daylight saving time, so a fixed offset is correct.
 */
export const DAY_MS = 86_400_000;
export const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

export const STAGES = [
  "germination",
  "seedling",
  "vegetative",
  "ready_to_harvest",
  "harvested",
] as const satisfies readonly Stage[];

export function mytDayIndex(ts: number): number {
  return Math.floor((ts + MYT_OFFSET_MS) / DAY_MS);
}

/** Epoch ms of 00:00 MYT for the calendar day containing `ts`. */
export function startOfMytDay(ts: number): number {
  return mytDayIndex(ts) * DAY_MS - MYT_OFFSET_MS;
}

/** `YYYY-MM-DD` in MYT — handy for grouping and cache keys. */
export function mytDateKey(ts: number): string {
  return new Date(ts + MYT_OFFSET_MS).toISOString().slice(0, 10);
}

export function addMytDays(ts: number, days: number): number {
  return startOfMytDay(ts) + days * DAY_MS;
}

/** Whole calendar days from `from` to `to` (positive = future). */
export function mytDaysBetween(from: number, to: number): number {
  return mytDayIndex(to) - mytDayIndex(from);
}

export function stageIndex(stage: Stage): number {
  return STAGES.indexOf(stage);
}

export function nextStage(stage: Stage): Stage | null {
  const i = STAGES.indexOf(stage);
  if (i < 0 || i >= STAGES.length - 1) return null;
  return STAGES[i + 1] ?? null;
}

export function isTerminalStage(stage: Stage): boolean {
  return stage === "harvested";
}

export function totalGrowDays(crop: {
  germinationDays: number;
  seedlingDays: number;
  vegetativeDays: number;
}): number {
  return crop.germinationDays + crop.seedlingDays + crop.vegetativeDays;
}

/** Nursery lead time: how long a replacement crop needs before it can be transplanted. */
export function nurseryLeadDays(crop: { germinationDays: number; seedlingDays: number }): number {
  return crop.germinationDays + crop.seedlingDays;
}

export interface BatchDateInput {
  /** Germination start; date-only is enough, noon is used to avoid edge cases. */
  startedAt: number;
  crop: { germinationDays: number; seedlingDays: number; vegetativeDays: number };
  nextCrop?: { germinationDays: number; seedlingDays: number } | null;
  abIntervalDays?: number | null;
  /** Defaults to the start day when AB reminders have not been set. */
  abFrom?: number | null;
}

export interface BatchDateResult {
  startedAt: number;
  expectedHarvestAt: number;
  nextGerminateAt: number | null;
  nextAbDueAt: number | null;
  stageDates: StageDates;
}

export interface StageDates {
  germinationAt: number;
  seedlingAt: number;
  vegetativeAt: number;
  readyToHarvestAt: number;
  harvestAt: number;
}

/**
 * Zero-Gap Scheduler (spec §6.1):
 *   leadTimeDays = nextCrop.germinationDays + nextCrop.seedlingDays
 *   nextGerminateAt = expectedHarvestAt - leadTimeDays * DAY_MS
 */
export function computeBatchDates(input: BatchDateInput): BatchDateResult {
  const startDay = startOfMytDay(input.startedAt);
  const grow = totalGrowDays(input.crop);
  const harvestAt = addMytDays(startDay, grow);
  const lead = input.nextCrop ? nurseryLeadDays(input.nextCrop) : null;
  const nextGerminateAt = lead !== null ? startDay + (grow - lead) * DAY_MS : null;
  const abInterval = input.abIntervalDays ?? null;
  const abFrom = input.abFrom ?? startDay;
  const nextAbDueAt = abInterval !== null ? addMytDays(abFrom, abInterval) : null;

  return {
    startedAt: startDay,
    expectedHarvestAt: harvestAt,
    nextGerminateAt,
    nextAbDueAt,
    stageDates: {
      germinationAt: startDay,
      seedlingAt: addMytDays(startDay, input.crop.germinationDays),
      vegetativeAt: addMytDays(startDay, input.crop.germinationDays + input.crop.seedlingDays),
      readyToHarvestAt: harvestAt,
      harvestAt,
    },
  };
}

/** AB reminder is rescheduled from the day of the top-up, never from "now". */
export function nextAbDueAfterTopUp(topUpAt: number, intervalDays: number): number {
  return addMytDays(topUpAt, intervalDays);
}

/** Compare a due date against "today" in MYT days. */
export function taskStateFor(dueAt: number, now: number): TaskState {
  const delta = mytDaysBetween(now, dueAt);
  if (delta < 0) return "overdue";
  if (delta === 0) return "due";
  return "ok";
}

/** Negative when overdue. */
export function daysUntil(dueAt: number, now: number): number {
  return mytDaysBetween(now, dueAt);
}
