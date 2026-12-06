import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateShort,
  formatDateTime,
  formatDays,
  formatRelativeDay,
  formatSlotCount,
  formatWeekdayDate,
  fromDateInputValue,
  toDateInputValue,
} from "@/lib/format";

/** MYT is a fixed UTC+8, so these fixtures are device-timezone independent. */
const JAN_12_2027_NOON_MYT = Date.UTC(2027, 0, 12, 4, 0, 0); // 12:00 MYT
const JAN_10_2027_NOON_MYT = Date.UTC(2027, 0, 10, 4, 0, 0);

describe("formatDate", () => {
  it("uses MYT calendar days regardless of UTC time", () => {
    // 2027-01-11T23:30Z is already 12 Jan in Malaysia.
    const lateUtc = Date.UTC(2027, 0, 11, 23, 30, 0);
    expect(formatDate(lateUtc, "en")).toBe("12 Jan 2027");
    expect(formatDate(lateUtc, "ms")).toBe("12 Jan 2027");
  });

  it("localizes month names", () => {
    expect(formatDate(Date.UTC(2027, 7, 31, 4), "ms")).toBe("31 Ogo 2027");
    expect(formatDate(Date.UTC(2027, 7, 31, 4), "en")).toBe("31 Aug 2027");
    expect(formatDateShort(JAN_12_2027_NOON_MYT, "ms")).toBe("12 Jan");
  });
});

describe("formatWeekdayDate and formatDateTime", () => {
  it("prints the MYT weekday and 24-hour time", () => {
    expect(formatWeekdayDate(JAN_12_2027_NOON_MYT, "ms")).toBe("Selasa, 12 Jan 2027");
    expect(formatWeekdayDate(JAN_12_2027_NOON_MYT, "en")).toBe("Tuesday, 12 Jan 2027");
    expect(formatDateTime(JAN_12_2027_NOON_MYT, "en")).toBe("12 Jan 2027, 12:00");
  });
});

describe("formatRelativeDay", () => {
  const now = JAN_10_2027_NOON_MYT;

  it("handles today, tomorrow and yesterday", () => {
    expect(formatRelativeDay(now, "ms", now)).toBe("Hari ini");
    expect(formatRelativeDay(now + 86_400_000, "en", now)).toBe("Tomorrow");
    expect(formatRelativeDay(now - 86_400_000, "ms", now)).toBe("Semalam");
  });

  it("counts future days and overdue days", () => {
    expect(formatRelativeDay(now + 2 * 86_400_000, "ms", now)).toBe("2 hari lagi");
    expect(formatRelativeDay(now + 2 * 86_400_000, "en", now)).toBe("In 2 days");
    expect(formatRelativeDay(now - 3 * 86_400_000, "ms", now)).toBe("Lewat 3 hari");
    expect(formatRelativeDay(now - 3 * 86_400_000, "en", now)).toBe("3 days overdue");
  });

  it("is based on MYT midnights, not elapsed hours", () => {
    // 20:00 MYT on the 10th vs 01:00 MYT on the 11th = tomorrow, not "today".
    const evening = Date.UTC(2027, 0, 10, 12, 0, 0); // 20:00 MYT
    const nextMorning = Date.UTC(2027, 0, 10, 17, 0, 0); // 01:00 MYT on the 11th
    expect(formatRelativeDay(nextMorning, "en", evening)).toBe("Tomorrow");
  });
});

describe("formatDays and formatSlotCount", () => {
  it("pluralizes English and keeps BM invariant", () => {
    expect(formatDays(1, "en")).toBe("1 day");
    expect(formatDays(25, "en")).toBe("25 days");
    expect(formatDays(1, "ms")).toBe("1 hari");
    expect(formatDays(25, "ms")).toBe("25 hari");
  });

  it("formats slot counts", () => {
    expect(formatSlotCount(2, 6, "ms")).toBe("2/6 slot");
    expect(formatSlotCount(2, 6, "en")).toBe("2/6 slots");
  });
});

describe("date input helpers", () => {
  it("round-trips a MYT calendar day through YYYY-MM-DD", () => {
    expect(toDateInputValue(JAN_12_2027_NOON_MYT)).toBe("2027-01-12");
    expect(toDateInputValue(fromDateInputValue("2027-01-12"))).toBe("2027-01-12");
  });

  it("anchors the parsed value inside the MYT day", () => {
    const parsed = fromDateInputValue("2027-01-12");
    expect(toDateInputValue(parsed)).toBe("2027-01-12");
    expect(toDateInputValue(parsed - 3 * 60 * 60 * 1000)).toBe("2027-01-12");
  });
});
