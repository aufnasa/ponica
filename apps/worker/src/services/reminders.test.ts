import type { PushPayload } from "./web-push.js";
import { describe, expect, it } from "vitest";
import {
  buildHouseholdReminderInputs,
  buildReminderNotifications,
  testNotification,
  type HouseholdMember,
  type HouseholdReminderBatch,
  type ReminderBatch,
  type ReminderInput,
} from "./reminders.js";

// 2027-01-12T02:00:00Z = 10:00 MYT on Tuesday 12 Jan 2027.
const NOW = Date.UTC(2027, 0, 12, 2, 0, 0);
const DAY = 86_400_000;

const PREFS = { pushGerminate: true, pushAb: true, pushHarvest: true };

function batch(overrides: Partial<ReminderBatch> = {}): ReminderBatch {
  return {
    batchId: "batch-1",
    systemName: "Sistem Balkoni",
    cropNameEn: "Water Spinach",
    cropNameMs: "Kangkung",
    stage: "vegetative",
    nextGerminateAt: null,
    nextAbDueAt: null,
    expectedHarvestAt: NOW + 10 * DAY,
    childBatchId: null,
    ...overrides,
  };
}

function input(batchOverrides: Partial<ReminderBatch> = {}, owner = {}): ReminderInput {
  return {
    owner: { userId: "user-1", locale: "ms", prefs: PREFS, ...owner },
    batch: batch(batchOverrides),
  };
}

function notificationsFor(inputs: ReminderInput[]): PushPayload[] {
  return buildReminderNotifications(inputs, NOW).map((reminder) => reminder.notification);
}

describe("reminder builder", () => {
  it("builds a localized germinate reminder when the nursery date is due", () => {
    const ms = notificationsFor([input({ nextGerminateAt: NOW })]);
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({
      kind: "germinate",
      title: "Masa untuk menyemai",
      url: "/batch/batch-1",
      tag: "ponica:germinate:batch-1",
      locale: "ms",
    });
    expect(ms[0]?.body).toContain("Semai Kangkung hari ini");

    const en = notificationsFor([input({ nextGerminateAt: NOW - DAY }, { locale: "en" })]);
    expect(en[0]?.title).toBe("Time to sow");
    expect(en[0]?.body).toContain("Sow Water Spinach today");
  });

  it("skips germinate reminders when a child batch already exists", () => {
    expect(notificationsFor([input({ nextGerminateAt: NOW, childBatchId: "child-1" })])).toHaveLength(0);
  });

  it("skips reminders that are not due yet", () => {
    const inputs = [
      input({ nextGerminateAt: NOW + DAY, nextAbDueAt: NOW + DAY, expectedHarvestAt: NOW + DAY }),
    ];
    expect(notificationsFor(inputs)).toHaveLength(0);
  });

  it("localizes the overdue AB top-up with the day delta", () => {
    const ms = notificationsFor([input({ nextAbDueAt: NOW - 2 * DAY })]);
    expect(ms[0]?.kind).toBe("ab_topup");
    expect(ms[0]?.body).toBe("Top-up AB untuk Sistem Balkoni (2 hari lewat).");
    expect(ms[0]?.tag).toBe("ponica:ab_topup:batch-1");

    const en = notificationsFor([input({ nextAbDueAt: NOW - DAY }, { locale: "en" })]);
    expect(en[0]?.body).toBe("AB top-up for Sistem Balkoni (1 day overdue).");
  });

  it("builds the harvest reminder when the date is due or the stage is ready", () => {
    const due = notificationsFor([input({ expectedHarvestAt: NOW })]);
    expect(due[0]?.kind).toBe("harvest");
    expect(due[0]?.body).toContain("Kangkung di Sistem Balkoni sedia untuk dituai");

    const readyEarly = notificationsFor([
      input({ expectedHarvestAt: NOW + 5 * DAY, stage: "ready_to_harvest" }),
    ]);
    expect(readyEarly[0]?.kind).toBe("harvest");
    expect(readyEarly[0]?.body).not.toContain("lewat");
  });

  it("respects per-user preferences", () => {
    const inputs = [
      input(
        { nextGerminateAt: NOW, nextAbDueAt: NOW, expectedHarvestAt: NOW },
        { prefs: { pushGerminate: false, pushAb: true, pushHarvest: false } },
      ),
    ];
    const notifications = notificationsFor(inputs);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.kind).toBe("ab_topup");
  });

  it("returns one notification per due item, sorted deterministically", () => {
    const reminders = buildReminderNotifications(
      [
        input({ nextAbDueAt: NOW, expectedHarvestAt: NOW }),
        input({ nextGerminateAt: NOW }, { userId: "user-0" }),
      ],
      NOW,
    );
    expect(reminders.map((reminder) => `${reminder.userId}:${reminder.kind}`)).toEqual([
      "user-0:germinate",
      "user-1:ab_topup",
      "user-1:harvest",
    ]);
  });

  it("localizes the test notification", () => {
    expect(testNotification("ms")).toMatchObject({
      kind: "test",
      title: "Peringatan ujian",
      url: "/tetapan",
      locale: "ms",
    });
    expect(testNotification("en").title).toBe("Test notification");
  });
});

describe("cron fan-out across household members", () => {
  it("builds one localized notification per active member for a shared due batch", () => {
    const dueBatch: HouseholdReminderBatch = {
      ownerId: "owner-1",
      batch: {
        batchId: "batch-1",
        systemName: "Sistem Balkoni",
        cropNameEn: "Water Spinach",
        cropNameMs: "Kangkung",
        stage: "vegetative",
        nextGerminateAt: null,
        nextAbDueAt: NOW,
        expectedHarvestAt: NOW + 10 * DAY,
        childBatchId: null,
      },
    };
    const membersByOwner = new Map<string, HouseholdMember[]>([
      [
        "owner-1",
        [
          { userId: "owner-1", locale: "ms", prefs: PREFS },
          { userId: "member-1", locale: "en", prefs: PREFS },
          // invited accounts cannot sign in yet and must not receive reminders
        ],
      ],
    ]);
    const inputs = buildHouseholdReminderInputs([dueBatch], membersByOwner);
    expect(inputs).toHaveLength(2);
    const reminders = buildReminderNotifications(inputs, NOW);
    expect(reminders.map((reminder) => `${reminder.userId}:${reminder.kind}`)).toEqual([
      "member-1:ab_topup",
      "owner-1:ab_topup",
    ]);
    const byUser = new Map(reminders.map((reminder) => [reminder.userId, reminder.notification]));
    expect(byUser.get("owner-1")?.body).toBe("Top-up AB untuk Sistem Balkoni hari ini.");
    expect(byUser.get("member-1")?.body).toBe("AB top-up for Sistem Balkoni today.");
    expect(byUser.get("member-1")?.locale).toBe("en");
  });

  it("respects each member's own push preferences", () => {
    const dueBatch: HouseholdReminderBatch = {
      ownerId: "owner-1",
      batch: {
        batchId: "batch-1",
        systemName: "Sistem Balkoni",
        cropNameEn: "Water Spinach",
        cropNameMs: "Kangkung",
        stage: "vegetative",
        nextGerminateAt: NOW,
        nextAbDueAt: NOW,
        expectedHarvestAt: NOW + 10 * DAY,
        childBatchId: null,
      },
    };
    const membersByOwner = new Map<string, HouseholdMember[]>([
      [
        "owner-1",
        [
          { userId: "owner-1", locale: "ms", prefs: PREFS },
          {
            userId: "member-1",
            locale: "ms",
            prefs: { pushGerminate: true, pushAb: false, pushHarvest: false },
          },
        ],
      ],
    ]);
    const notifications = buildReminderNotifications(
      buildHouseholdReminderInputs([dueBatch], membersByOwner),
      NOW,
    );
    expect(notifications.map((reminder) => `${reminder.userId}:${reminder.kind}`)).toEqual([
      "member-1:germinate",
      "owner-1:germinate",
      "owner-1:ab_topup",
    ]);
  });

  it("produces no inputs for a household with no active members", () => {
    const dueBatch: HouseholdReminderBatch = {
      ownerId: "owner-without-members",
      batch: {
        batchId: "batch-1",
        systemName: "S",
        cropNameEn: "Lettuce",
        cropNameMs: "Salad",
        stage: "vegetative",
        nextGerminateAt: null,
        nextAbDueAt: NOW,
        expectedHarvestAt: NOW + 5 * DAY,
        childBatchId: null,
      },
    };
    expect(buildHouseholdReminderInputs([dueBatch], new Map())).toEqual([]);
  });
});
