import { useEffect, useState } from "react";
import { MYT_OFFSET_MS, mytDayIndex } from "@ponica/shared";
import type { Locale } from "@ponica/shared";
import i18n from "./i18n";

/**
 * Date + relative-time helpers. Every calendar day in Ponica is a MYT (UTC+8) day and
 * every timestamp is epoch ms. Pages must never call `toLocaleDateString` themselves.
 */

const MONTHS: Record<Locale, readonly string[]> = {
  ms: ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogo", "Sep", "Okt", "Nov", "Dis"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

const WEEKDAYS: Record<Locale, readonly string[]> = {
  ms: ["Ahad", "Isnin", "Selasa", "Rabu", "Khamis", "Jumaat", "Sabtu"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
};

interface MytParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hours: number;
  minutes: number;
}

/** Wall-clock components of `ts` in MYT, independent of the device time zone. */
function mytParts(ts: number): MytParts {
  const date = new Date(ts + MYT_OFFSET_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
    weekday: date.getUTCDay(),
    hours: date.getUTCHours(),
    minutes: date.getUTCMinutes(),
  };
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function monthName(locale: Locale, index: number): string {
  return MONTHS[locale][index] ?? "";
}

function weekdayName(locale: Locale, index: number): string {
  return WEEKDAYS[locale][index] ?? "";
}

/** "12 Jan 2027" (BM and EN share this format). */
export function formatDate(ts: number, locale: Locale): string {
  const parts = mytParts(ts);
  return `${parts.day} ${monthName(locale, parts.month)} ${parts.year}`;
}

/** "12 Jan" — for compact figures where the year is obvious. */
export function formatDateShort(ts: number, locale: Locale): string {
  const parts = mytParts(ts);
  return `${parts.day} ${monthName(locale, parts.month)}`;
}

/** "Sabtu, 12 Jan 2027" / "Saturday, 12 Jan 2027". */
export function formatWeekdayDate(ts: number, locale: Locale): string {
  const parts = mytParts(ts);
  return `${weekdayName(locale, parts.weekday)}, ${parts.day} ${monthName(locale, parts.month)} ${parts.year}`;
}

/**
 * "Hari ini" | "Esok" | "Semalam" | "3 hari lagi" | "Lewat 2 hari" (EN mirrored).
 * The count is always the absolute number of MYT calendar days.
 */
export function formatRelativeDay(ts: number, locale: Locale, now: number = Date.now()): string {
  const delta = mytDayIndex(ts) - mytDayIndex(now);
  if (delta === 0) return i18n.t("relative.today", { lng: locale });
  if (delta === 1) return i18n.t("relative.tomorrow", { lng: locale });
  if (delta === -1) return i18n.t("relative.yesterday", { lng: locale });
  if (delta > 1) return i18n.t("relative.inDays", { count: delta, lng: locale });
  return i18n.t("relative.overdueDays", { count: Math.abs(delta), lng: locale });
}

/** "25 hari" / "25 days" with correct pluralisation. */
export function formatDays(days: number, locale: Locale): string {
  return i18n.t("units.days", { count: days, lng: locale });
}

/** "12 Jan 2027, 20:00" — 24-hour MYT time. */
export function formatDateTime(ts: number, locale: Locale): string {
  const parts = mytParts(ts);
  return `${formatDate(ts, locale)}, ${pad2(parts.hours)}:${pad2(parts.minutes)}`;
}

/** "2/6 slot" / "2/6 slots". */
export function formatSlotCount(used: number, total: number, locale: Locale): string {
  return i18n.t("units.slots", { used, total, lng: locale });
}

/** Ticking "now" for relative labels; also refreshes when the tab becomes visible again. */
export function useNow(intervalMs: number = 60_000): number {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, Math.max(1_000, intervalMs));
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs]);

  return now;
}

/** `YYYY-MM-DD` in MYT — the value shape used by `<input type="date">` / DateField. */
export function toDateInputValue(ts: number): string {
  return new Date(ts + MYT_OFFSET_MS).toISOString().slice(0, 10);
}

/** Midday MYT of a `YYYY-MM-DD` input value, avoiding midnight/UTC edge cases. */
export function fromDateInputValue(value: string): number {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return Number.NaN;
  return Date.UTC(year, month - 1, day) - MYT_OFFSET_MS + 12 * 60 * 60 * 1000;
}
