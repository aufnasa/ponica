import { describe, expect, it, vi } from "vitest";
import {
  AUDIT_EVENT_RETENTION_MS,
  MAX_PUSH_SENDS_PER_RUN,
  RATE_LIMIT_RETENTION_MS,
  planReminderDeliveries,
  purgeHousekeepingRows,
} from "./cron.js";
import type { Reminder } from "./services/reminders.js";
import type { PushPayload, PushTarget } from "./services/web-push.js";

const NOW = Date.UTC(2027, 5, 1, 0, 0, 0);

function notification(batchId: string): PushPayload {
  return {
    title: "Top-up AB",
    body: "Top-up AB hari ini.",
    url: `/batch/${batchId}`,
    tag: `ponica:ab_topup:${batchId}`,
    kind: "ab_topup",
    locale: "ms",
  };
}

function reminder(userId: string, batchId: string): Reminder {
  return {
    userId,
    locale: "ms",
    notification: notification(batchId),
    kind: "ab_topup",
    batchId,
  };
}

function target(id: string): PushTarget {
  return {
    id,
    endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
    p256dh: "p256dh",
    auth: "auth",
  };
}

describe("cron push send budget", () => {
  it("caps a run at the documented per-invocation send budget", () => {
    expect(MAX_PUSH_SENDS_PER_RUN).toBe(40);
  });

  it("stops after the budget and reports the held-back deliveries", () => {
    const reminders = [reminder("user-1", "batch-1")];
    // 100 subscribed devices for one user.
    const subscriptions = new Map<string, PushTarget[]>([
      ["user-1", Array.from({ length: 100 }, (_, index) => target(`sub-${String(index).padStart(3, "0")}`))],
    ]);

    const plan = planReminderDeliveries(reminders, subscriptions);

    expect(plan.deliveries).toHaveLength(MAX_PUSH_SENDS_PER_RUN);
    expect(plan.skipped).toBe(60);
    expect(plan.truncated).toBe(true);
  });

  it("does not truncate a run that fits in the budget", () => {
    const reminders = [reminder("user-1", "batch-1"), reminder("user-2", "batch-2")];
    const subscriptions = new Map<string, PushTarget[]>([
      ["user-1", [target("sub-2"), target("sub-1")]],
      ["user-2", [target("sub-3")]],
    ]);

    const plan = planReminderDeliveries(reminders, subscriptions);

    expect(plan.deliveries).toHaveLength(3);
    expect(plan.skipped).toBe(0);
    expect(plan.truncated).toBe(false);
    // Targets are sorted by subscription id, not insertion order.
    expect(plan.deliveries.map((delivery) => delivery.target.id)).toEqual(["sub-1", "sub-2", "sub-3"]);
    expect(plan.deliveries.map((delivery) => delivery.reminder.batchId)).toEqual([
      "batch-1",
      "batch-1",
      "batch-2",
    ]);
  });

  it("is deterministic regardless of the input target order and honours a custom budget", () => {
    const subscriptions = new Map<string, PushTarget[]>([
      ["user-1", [target("sub-3"), target("sub-1"), target("sub-2")]],
    ]);
    const first = planReminderDeliveries([reminder("user-1", "batch-1")], subscriptions, 2);
    const shuffled = new Map<string, PushTarget[]>([
      ["user-1", [target("sub-2"), target("sub-3"), target("sub-1")]],
    ]);
    const second = planReminderDeliveries([reminder("user-1", "batch-1")], shuffled, 2);

    expect(first.deliveries.map((delivery) => delivery.target.id)).toEqual(["sub-1", "sub-2"]);
    expect(second.deliveries.map((delivery) => delivery.target.id)).toEqual(["sub-1", "sub-2"]);
    expect(first.skipped).toBe(1);
    expect(second.skipped).toBe(1);
  });

  it("leaves reminders without subscriptions unattempted but not skipped", () => {
    const subscriptions = new Map<string, PushTarget[]>([["user-2", [target("sub-9")]]]);
    const plan = planReminderDeliveries(
      [reminder("user-1", "batch-1"), reminder("user-2", "batch-2")],
      subscriptions,
    );
    expect(plan.deliveries).toHaveLength(1);
    expect(plan.skipped).toBe(0);
  });
});

interface RecordedHousekeepingCall {
  sql: string;
  params: unknown[];
}

function fakeD1(
  changes: { rateLimits: number; auditEvents: number },
  failures: { rateLimits?: boolean; auditEvents?: boolean } = {},
): { db: D1Database; calls: RecordedHousekeepingCall[] } {
  const calls: RecordedHousekeepingCall[] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind: (...params: unknown[]) => ({
          run: async () => {
            calls.push({ sql, params });
            const isRateLimit = sql.includes("rate_limits");
            if (isRateLimit ? failures.rateLimits : failures.auditEvents) {
              throw new Error("D1 unavailable");
            }
            return { meta: { changes: isRateLimit ? changes.rateLimits : changes.auditEvents } };
          },
        }),
      };
    },
  } as unknown as D1Database;
  return { db, calls };
}

describe("cron housekeeping", () => {
  it("purges expired rate-limit buckets and audit events older than 90 days", async () => {
    const { db, calls } = fakeD1({ rateLimits: 12, auditEvents: 3 });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const result = await purgeHousekeepingRows(db, NOW);
      expect(result).toEqual({ rateLimits: 12, auditEvents: 3 });
      expect(calls).toHaveLength(2);
      expect(calls[0]!.sql).toBe("DELETE FROM rate_limits WHERE window_end < ?");
      expect(calls[0]!.params).toEqual([NOW - RATE_LIMIT_RETENTION_MS]);
      expect(calls[1]!.sql).toBe("DELETE FROM audit_events WHERE created_at < ?");
      expect(calls[1]!.params).toEqual([NOW - AUDIT_EVENT_RETENTION_MS]);
      expect(log).toHaveBeenCalledWith("cron housekeeping complete", JSON.stringify(result));
    } finally {
      log.mockRestore();
    }
  });

  it("logs nothing when nothing was pruned", async () => {
    const { db } = fakeD1({ rateLimits: 0, auditEvents: 0 });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await purgeHousekeepingRows(db, NOW);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("swallows a failed purge so the reminder run still succeeds", async () => {
    const { db } = fakeD1(
      { rateLimits: 5, auditEvents: 0 },
      { rateLimits: true },
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(purgeHousekeepingRows(db, NOW)).resolves.toEqual({
        rateLimits: 0,
        auditEvents: 0,
      });
      expect(consoleError).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });
});
