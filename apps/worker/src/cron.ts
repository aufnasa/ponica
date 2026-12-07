import { DEFAULT_LOCALE, type Locale, type Stage } from "@ponica/shared";
import { eq, isNotNull } from "drizzle-orm";
import { getDb } from "./db/context.js";
import { deleteSubscriptionsByIds, loadSubscriptionsForUsers } from "./db/queries.js";
import { batches, crops, hydroSystems, userSettings, users } from "./db/schema.js";
import type { Env } from "./env.js";
import {
  buildHouseholdReminderInputs,
  buildReminderNotifications,
  type HouseholdMember,
  type HouseholdReminderBatch,
  type Reminder,
  type ReminderBatch,
  type ReminderPrefs,
} from "./services/reminders.js";
import { readVapidKeys, sendWebPush, type PushTarget } from "./services/web-push.js";

/**
 * Cron reminder job (`0 0 * * *` = 08:00 MYT). Due batches are household-scoped: each
 * household member (owner + active members) receives the localized germinate/AB/harvest
 * reminders for the shared garden, subject to their own preferences and locale, on their
 * own subscriptions. Writes no domain rows; prunes 404/410 endpoints.
 *
 * Hardening: a hard per-invocation send budget keeps the run inside Cloudflare's Free
 * plan subrequest limit, the order is deterministic, and the result reports how many
 * deliveries were held back (`skipped`) so a shortened run is visible in the log line.
 */
export interface ReminderJobResult {
  reminders: number;
  sent: number;
  pruned: number;
  /** Push deliveries held back because the per-run send budget was reached. */
  skipped: number;
  /** True when the send budget shortened this run (some reminders were not attempted). */
  truncated: boolean;
}

/**
 * Cloudflare Workers Free allows 50 subrequests per invocation. Each push POST is one
 * subrequest and the job also reads D1/KV, so cap sends at 40 and leave headroom for the
 * queries, pruning delete and housekeeping statements.
 */
export const MAX_PUSH_SENDS_PER_RUN = 40;

export interface ReminderDelivery {
  reminder: Reminder;
  target: PushTarget;
}

export interface ReminderDeliveryPlan {
  deliveries: ReminderDelivery[];
  skipped: number;
  truncated: boolean;
}

/** Stable order: reminder order first, then subscription id/endpoint. */
function compareTargets(left: PushTarget, right: PushTarget): number {
  return (
    (left.id ?? "").localeCompare(right.id ?? "") || left.endpoint.localeCompare(right.endpoint)
  );
}

/**
 * Bound the fan-out deterministically: the first `budget` deliveries are attempted and
 * everything after that is counted as skipped. The plan is pure, so the budget/order
 * behaviour is unit-tested without a Worker invocation.
 */
export function planReminderDeliveries(
  reminders: Reminder[],
  subscriptionsByUser: Map<string, PushTarget[]>,
  budget: number = MAX_PUSH_SENDS_PER_RUN,
): ReminderDeliveryPlan {
  const deliveries: ReminderDelivery[] = [];
  let skipped = 0;
  for (const reminder of reminders) {
    const targets = [...(subscriptionsByUser.get(reminder.userId) ?? [])].sort(compareTargets);
    for (const target of targets) {
      if (deliveries.length >= budget) {
        skipped += 1;
        continue;
      }
      deliveries.push({ reminder, target });
    }
  }
  return { deliveries, skipped, truncated: skipped > 0 };
}

function prefsFor(row: { pushGerminate: boolean; pushAb: boolean; pushHarvest: boolean } | null): ReminderPrefs {
  if (!row) return { pushGerminate: true, pushAb: true, pushHarvest: true };
  return {
    pushGerminate: row.pushGerminate,
    pushAb: row.pushAb,
    pushHarvest: row.pushHarvest,
  };
}

/**
 * Scheduled-job housekeeping (`src/index.ts` calls this through `runReminderJob`). Both
 * deletes are best-effort: they keep the D1 database small but must never fail a run.
 */
export const RATE_LIMIT_RETENTION_MS = 60 * 60 * 1000;
/** Documented audit retention: 90 days. */
export const AUDIT_EVENT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export interface CronHousekeepingResult {
  rateLimits: number;
  auditEvents: number;
}

export async function purgeHousekeepingRows(
  db: D1Database,
  now: number,
): Promise<CronHousekeepingResult> {
  const result: CronHousekeepingResult = { rateLimits: 0, auditEvents: 0 };
  try {
    const deleted = await db
      .prepare("DELETE FROM rate_limits WHERE window_end < ?")
      .bind(now - RATE_LIMIT_RETENTION_MS)
      .run();
    result.rateLimits = Number(deleted.meta?.changes ?? 0);
  } catch (error) {
    console.error("cron housekeeping: rate-limit purge failed", error);
  }
  try {
    const deleted = await db
      .prepare("DELETE FROM audit_events WHERE created_at < ?")
      .bind(now - AUDIT_EVENT_RETENTION_MS)
      .run();
    result.auditEvents = Number(deleted.meta?.changes ?? 0);
  } catch (error) {
    console.error("cron housekeeping: audit-event purge failed", error);
  }
  if (result.rateLimits > 0 || result.auditEvents > 0) {
    console.log("cron housekeeping complete", JSON.stringify(result));
  }
  return result;
}

export async function runReminderJob(env: Env, now: number): Promise<ReminderJobResult> {
  try {
    return await runReminderFanout(env, now);
  } finally {
    // Runs even when the fan-out throws; failures are logged inside and swallowed.
    await purgeHousekeepingRows(env.DB, now);
  }
}

async function runReminderFanout(env: Env, now: number): Promise<ReminderJobResult> {
  const db = getDb(env.DB);

  const [rows, childRows, accountRows] = await Promise.all([
    db
      .select({
        batch: batches,
        system: hydroSystems,
        crop: crops,
        owner: users,
      })
      .from(batches)
      .innerJoin(hydroSystems, eq(batches.systemId, hydroSystems.id))
      .innerJoin(crops, eq(batches.cropId, crops.id))
      // Domain rows are owned by the household owner's account id (`dataUserId`).
      .innerJoin(users, eq(batches.userId, users.id))
      .where(eq(batches.status, "active"))
      // Deterministic order: the send budget always truncates the same tail.
      .orderBy(batches.createdAt, batches.id),
    db
      .select({ parentBatchId: batches.parentBatchId })
      .from(batches)
      .where(isNotNull(batches.parentBatchId)),
    db
      .select({ user: users, settings: userSettings })
      .from(users)
      .leftJoin(userSettings, eq(userSettings.userId, users.id))
      .orderBy(users.createdAt, users.id),
  ]);

  const children = new Set(
    childRows
      .map((row) => row.parentBatchId)
      .filter((id): id is string => typeof id === "string"),
  );

  // Active members grouped by the household (owner account id) they share.
  const membersByOwner = new Map<string, HouseholdMember[]>();
  for (const row of accountRows) {
    if (row.user.passwordHash === "") continue; // invited, cannot sign in yet
    const householdId = row.user.isOwner ? row.user.id : row.user.householdId ?? row.user.id;
    const locale = (row.settings?.language ?? DEFAULT_LOCALE) as Locale;
    const list = membersByOwner.get(householdId) ?? [];
    list.push({
      userId: row.user.id,
      locale,
      prefs: prefsFor(row.settings),
    });
    membersByOwner.set(householdId, list);
  }

  const householdBatches: HouseholdReminderBatch[] = rows.map((row) => {
    const batch: ReminderBatch = {
      batchId: row.batch.id,
      systemName: row.system.name,
      cropNameEn: row.crop.nameEn,
      cropNameMs: row.crop.nameMs,
      stage: row.batch.stage as Stage,
      nextGerminateAt: row.batch.nextGerminateAt,
      nextAbDueAt: row.batch.nextAbDueAt,
      expectedHarvestAt: row.batch.expectedHarvestAt,
      childBatchId: children.has(row.batch.id) ? "child" : null,
    };
    return { ownerId: row.owner.id, batch };
  });

  const inputs = buildHouseholdReminderInputs(householdBatches, membersByOwner);
  const reminders = buildReminderNotifications(inputs, now);
  if (reminders.length === 0) {
    return { reminders: 0, sent: 0, pruned: 0, skipped: 0, truncated: false };
  }

  const userIds = [...new Set(reminders.map((reminder) => reminder.userId))];
  const subscriptions = await loadSubscriptionsForUsers(db, userIds);
  if (subscriptions.length === 0) {
    return { reminders: reminders.length, sent: 0, pruned: 0, skipped: 0, truncated: false };
  }
  const subscriptionsByUser = new Map<string, PushTarget[]>();
  for (const subscription of subscriptions) {
    const list = subscriptionsByUser.get(subscription.userId) ?? [];
    list.push(subscription);
    subscriptionsByUser.set(subscription.userId, list);
  }

  const plan = planReminderDeliveries(reminders, subscriptionsByUser);
  if (plan.deliveries.length === 0) {
    return {
      reminders: reminders.length,
      sent: 0,
      pruned: 0,
      skipped: plan.skipped,
      truncated: plan.truncated,
    };
  }

  // Never generate the keypair here: the cron has no request origin, so a key created
  // in this context would carry a placeholder VAPID `sub` (mailto:admin@ponica.local) and
  // outlive every later deploy. Keys are created by GET /api/push/vapid-public-key, which
  // is also the only way a browser can subscribe — no keys means nothing to deliver to.
  const keys = await readVapidKeys(env.KV);
  if (!keys) {
    console.error("reminders: no VAPID keys in KV; skipping (no subscription can exist yet)");
    return {
      reminders: reminders.length,
      sent: 0,
      pruned: 0,
      skipped: plan.skipped,
      truncated: plan.truncated,
    };
  }

  let sent = 0;
  const gone = new Set<string>();
  for (const { reminder, target } of plan.deliveries) {
    const result = await sendWebPush(keys, target, reminder.notification, { now });
    if (result === "ok") sent += 1;
    else if (result === "gone" && target.id) gone.add(target.id);
  }
  await deleteSubscriptionsByIds(db, [...gone]);
  return {
    reminders: reminders.length,
    sent,
    pruned: gone.size,
    skipped: plan.skipped,
    truncated: plan.truncated,
  };
}
