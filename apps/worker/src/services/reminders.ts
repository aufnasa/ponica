import { daysUntil, type Locale, type Stage } from "@ponica/shared";
import type { PushPayload } from "./web-push.js";

/**
 * Daily reminder builder (technical spec §6.5, api-contract "Cron"). Pure and unit-tested:
 * the cron handler feeds it active batches + each owner's preferences and sends the
 * returned localized notifications. It never writes domain rows.
 */
export type ReminderKind = "germinate" | "ab_topup" | "harvest";

export interface ReminderPrefs {
  pushGerminate: boolean;
  pushAb: boolean;
  pushHarvest: boolean;
}

export interface ReminderOwner {
  userId: string;
  locale: Locale;
  prefs: ReminderPrefs;
}

export interface ReminderBatch {
  batchId: string;
  systemName: string;
  cropNameEn: string;
  cropNameMs: string;
  stage: Stage;
  nextGerminateAt: number | null;
  nextAbDueAt: number | null;
  expectedHarvestAt: number;
  /** Non-null once the succession child exists: the germinate task is done. */
  childBatchId: string | null;
}

export interface ReminderInput {
  owner: ReminderOwner;
  batch: ReminderBatch;
}

/** One due batch and the household owner (dataUserId) whose garden it belongs to. */
export interface HouseholdReminderBatch {
  ownerId: string;
  batch: ReminderBatch;
}

/** An active member of a household: their own locale, push preferences and devices. */
export interface HouseholdMember {
  userId: string;
  locale: Locale;
  prefs: ReminderPrefs;
}

/**
 * Cron fan-out: a household garden can have several active members, and each gets the
 * reminder in their own language and subject to their own push preferences. Unknown
 * owners (e.g. a membership removed mid-run) simply produce no reminders.
 */
export function buildHouseholdReminderInputs(
  batches: HouseholdReminderBatch[],
  membersByOwner: Map<string, HouseholdMember[]>,
): ReminderInput[] {
  const inputs: ReminderInput[] = [];
  for (const { ownerId, batch } of batches) {
    const members = [...(membersByOwner.get(ownerId) ?? [])].sort((left, right) =>
      left.userId.localeCompare(right.userId),
    );
    for (const member of members) {
      inputs.push({
        owner: { userId: member.userId, locale: member.locale, prefs: member.prefs },
        batch,
      });
    }
  }
  return inputs;
}

export interface Reminder {
  userId: string;
  locale: Locale;
  notification: PushPayload;
  kind: ReminderKind;
  batchId: string;
}

const KIND_ORDER: Record<ReminderKind, number> = { germinate: 0, ab_topup: 1, harvest: 2 };

function cropName(batch: ReminderBatch, locale: Locale): string {
  return locale === "en" ? batch.cropNameEn : batch.cropNameMs;
}

function pluralDays(locale: Locale, days: number): string {
  if (locale === "en") return days === 1 ? "1 day" : `${days} days`;
  return `${days} hari`;
}

export function germinateNotification(
  batch: ReminderBatch,
  locale: Locale,
): PushPayload {
  const crop = cropName(batch, locale);
  return {
    title: locale === "en" ? "Time to sow" : "Masa untuk menyemai",
    body:
      locale === "en"
        ? `Sow ${crop} today to follow the batch in ${batch.systemName}.`
        : `Semai ${crop} hari ini untuk sambung batch di ${batch.systemName}.`,
    url: `/batch/${batch.batchId}`,
    tag: `ponica:germinate:${batch.batchId}`,
    kind: "germinate",
    locale,
  };
}

export function abTopUpNotification(
  batch: ReminderBatch,
  locale: Locale,
  overdueDays: number,
): PushPayload {
  const overdue = overdueDays > 0 ? ` (${pluralDays(locale, overdueDays)} ${locale === "en" ? "overdue" : "lewat"})` : "";
  return {
    title: locale === "en" ? "AB top-up" : "Top-up AB",
    body:
      locale === "en"
        ? `AB top-up for ${batch.systemName}${overdue || " today"}.`
        : `Top-up AB untuk ${batch.systemName}${overdue || " hari ini"}.`,
    url: `/batch/${batch.batchId}`,
    tag: `ponica:ab_topup:${batch.batchId}`,
    kind: "ab_topup",
    locale,
  };
}

export function harvestNotification(
  batch: ReminderBatch,
  locale: Locale,
  overdueDays: number,
): PushPayload {
  const crop = cropName(batch, locale);
  const overdue =
    overdueDays > 0
      ? ` (${pluralDays(locale, overdueDays)} ${locale === "en" ? "overdue" : "lewat"})`
      : "";
  return {
    title: locale === "en" ? "Ready to harvest" : "Sedia tuai",
    body:
      locale === "en"
        ? `${crop} in ${batch.systemName} is ready to harvest${overdue}.`
        : `${crop} di ${batch.systemName} sedia untuk dituai${overdue}.`,
    url: `/batch/${batch.batchId}`,
    tag: `ponica:harvest:${batch.batchId}`,
    kind: "harvest",
    locale,
  };
}

export function testNotification(locale: Locale): PushPayload {
  return {
    title: locale === "en" ? "Test notification" : "Peringatan ujian",
    body:
      locale === "en"
        ? "Test notification from Ponica. Your reminders are working."
        : "Peringatan ujian daripada Ponica. Peringatan anda berfungsi.",
    url: "/tetapan",
    tag: "ponica:test",
    kind: "test",
    locale,
  };
}

/**
 * Build one notification per due item, respecting per-user preferences:
 * - germinate when `nextGerminateAt` is today/past and no child batch exists;
 * - AB top-up when `nextAbDueAt` is today/past;
 * - harvest when the expected harvest date is today/past or the batch is `ready_to_harvest`.
 */
export function buildReminderNotifications(
  inputs: ReminderInput[],
  now: number,
): Reminder[] {
  const reminders: Reminder[] = [];
  for (const input of inputs) {
    const { owner, batch } = input;
    if (batch.childBatchId === null && batch.nextGerminateAt !== null) {
      if (owner.prefs.pushGerminate && daysUntil(batch.nextGerminateAt, now) <= 0) {
        reminders.push({
          userId: owner.userId,
          locale: owner.locale,
          kind: "germinate",
          batchId: batch.batchId,
          notification: germinateNotification(batch, owner.locale),
        });
      }
    }
    if (batch.nextAbDueAt !== null && owner.prefs.pushAb) {
      const delta = daysUntil(batch.nextAbDueAt, now);
      if (delta <= 0) {
        reminders.push({
          userId: owner.userId,
          locale: owner.locale,
          kind: "ab_topup",
          batchId: batch.batchId,
          notification: abTopUpNotification(batch, owner.locale, -delta),
        });
      }
    }
    if (owner.prefs.pushHarvest) {
      const delta = daysUntil(batch.expectedHarvestAt, now);
      if (delta <= 0 || batch.stage === "ready_to_harvest") {
        reminders.push({
          userId: owner.userId,
          locale: owner.locale,
          kind: "harvest",
          batchId: batch.batchId,
          notification: harvestNotification(batch, owner.locale, Math.max(0, -delta)),
        });
      }
    }
  }
  return reminders.sort((left, right) => {
    if (left.userId !== right.userId) return left.userId.localeCompare(right.userId);
    if (left.kind !== right.kind) return KIND_ORDER[left.kind] - KIND_ORDER[right.kind];
    return left.batchId.localeCompare(right.batchId);
  });
}
