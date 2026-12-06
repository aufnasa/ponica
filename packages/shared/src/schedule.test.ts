import { describe, expect, it } from "vitest";
import {
  addMytDays,
  computeBatchDates,
  daysUntil,
  mytDateKey,
  mytDaysBetween,
  nextAbDueAfterTopUp,
  nextStage,
  nurseryLeadDays,
  startOfMytDay,
  taskStateFor,
  totalGrowDays,
} from "./schedule.js";

const MYT = "+08:00";
const at = (iso: string) => Date.parse(`${iso}T00:00:00${MYT}`);

const kangkung = { germinationDays: 2, seedlingDays: 5, vegetativeDays: 18 };
const sawi = { germinationDays: 3, seedlingDays: 7, vegetativeDays: 20 };

describe("MYT calendar helpers", () => {
  it("resolves the MYT day containing a timestamp", () => {
    expect(mytDateKey(Date.parse("2026-12-06T10:48:00+08:00"))).toBe("2026-12-06");
    expect(mytDateKey(Date.parse("2026-12-06T23:59:00+08:00"))).toBe("2026-12-06");
    expect(mytDateKey(Date.parse("2026-12-07T00:01:00+08:00"))).toBe("2026-12-07");
  });

  it("normalises to 00:00 MYT", () => {
    const ts = Date.parse("2026-12-06T18:30:00+08:00");
    expect(startOfMytDay(ts)).toBe(at("2026-12-06"));
  });

  it("adds calendar days even across a month boundary", () => {
    expect(mytDateKey(addMytDays(at("2026-12-21"), 11))).toBe("2027-01-01");
  });

  it("counts whole days between two timestamps", () => {
    expect(mytDaysBetween(at("2026-12-06"), at("2026-12-31"))).toBe(25);
    expect(mytDaysBetween(at("2026-12-31"), at("2026-12-06"))).toBe(-25);
    expect(daysUntil(at("2026-12-09"), at("2026-12-06"))).toBe(3);
  });
});

describe("zero-gap scheduler", () => {
  it("computes grow totals from the crop preset", () => {
    expect(totalGrowDays(kangkung)).toBe(25);
    expect(nurseryLeadDays(sawi)).toBe(10);
  });

  it("dates a kangkung batch and its succession nursery batch", () => {
    const result = computeBatchDates({
      startedAt: at("2026-12-06"),
      crop: kangkung,
      nextCrop: sawi,
      abIntervalDays: 7,
    });

    expect(mytDateKey(result.startedAt)).toBe("2026-12-06");
    expect(mytDateKey(result.expectedHarvestAt)).toBe("2026-12-31");
    // harvest (31 Dec) minus sawi lead time (3 + 7 = 10 days) = 21 Dec
    expect(mytDateKey(result.nextGerminateAt ?? 0)).toBe("2026-12-21");
    expect(mytDateKey(result.nextAbDueAt ?? 0)).toBe("2026-12-13");
  });

  it("leaves nextGerminateAt empty when no next crop is planned", () => {
    const result = computeBatchDates({ startedAt: at("2026-12-06"), crop: kangkung });
    expect(result.nextGerminateAt).toBeNull();
    expect(result.nextAbDueAt).toBeNull();
  });

  it("schedules the stage dates in order", () => {
    const { stageDates } = computeBatchDates({ startedAt: at("2026-12-06"), crop: sawi });
    expect(mytDateKey(stageDates.seedlingAt)).toBe("2026-12-09");
    expect(mytDateKey(stageDates.vegetativeAt)).toBe("2026-12-16");
    expect(mytDateKey(stageDates.readyToHarvestAt)).toBe("2027-01-05");
    expect(stageDates.harvestAt).toBe(stageDates.readyToHarvestAt);
  });

  it("reschedules AB from the top-up day, not from now", () => {
    const topUpDay = at("2026-12-14");
    expect(mytDateKey(nextAbDueAfterTopUp(topUpDay, 7))).toBe("2026-12-21");
  });

  it("walks stages forward and stops at harvested", () => {
    expect(nextStage("germination")).toBe("seedling");
    expect(nextStage("seedling")).toBe("vegetative");
    expect(nextStage("vegetative")).toBe("ready_to_harvest");
    expect(nextStage("ready_to_harvest")).toBe("harvested");
    expect(nextStage("harvested")).toBeNull();
  });
});

describe("task state", () => {
  const due = at("2026-12-13");

  it("is due on the due day, ok before, overdue after", () => {
    expect(taskStateFor(due, at("2026-12-12"))).toBe("ok");
    expect(taskStateFor(due, Date.parse("2026-12-13T09:00:00+08:00"))).toBe("due");
    expect(taskStateFor(due, at("2026-12-14"))).toBe("overdue");
    expect(taskStateFor(due, at("2026-12-20"))).toBe("overdue");
  });
});
