import { DEFAULT_LOCALE, type Locale, type Stage } from "@ponica/shared";
import { eq, isNotNull } from "drizzle-orm";
import { getDb } from "./db/context.js";
import { deleteSubscriptionsByIds, loadSubscriptionsForUsers } from "./db/queries.js";
import { batches, crops, hydroSystems, userSettings, users } from "./db/schema.js";
import type { Env } from "./env.js";
import {
  buildReminderNotifications,
  type ReminderBatch,
  type ReminderInput,
  type ReminderPrefs,
} from "./services/reminders.js";
import {
  getOrCreateVapidKeys,
  readVapidKeys,
  sendWebPush,
  type PushTarget,
} from "./services/web-push.js";

/**
 * Cron reminder job (`0 0 * * *` = 08:00 MYT). Reads due batches, builds one localized
 * notification per due item respecting per-user preferences, sends it to the owner's
 * subscriptions, and prunes 404/410 endpoints. Writes no domain rows.
 */
export interface ReminderJobResult {
  reminders: number;
  sent: number;
  pruned: number;
}

function prefsFor(row: { pushGerminate: boolean; pushAb: boolean; pushHarvest: boolean } | null): ReminderPrefs {
  if (!row) return { pushGerminate: true, pushAb: true, pushHarvest: true };
  return {
    pushGerminate: row.pushGerminate,
    pushAb: row.pushAb,
    pushHarvest: row.pushHarvest,
  };
}

export async function runReminderJob(env: Env, now: number): Promise<ReminderJobResult> {
  const db = getDb(env.DB);

  const [rows, childRows] = await Promise.all([
    db
      .select({
        batch: batches,
        system: hydroSystems,
        crop: crops,
        user: users,
        settings: userSettings,
      })
      .from(batches)
      .innerJoin(hydroSystems, eq(batches.systemId, hydroSystems.id))
      .innerJoin(crops, eq(batches.cropId, crops.id))
      .innerJoin(users, eq(batches.userId, users.id))
      .leftJoin(userSettings, eq(userSettings.userId, batches.userId))
      .where(eq(batches.status, "active")),
    db
      .select({ parentBatchId: batches.parentBatchId })
      .from(batches)
      .where(isNotNull(batches.parentBatchId)),
  ]);

  const children = new Set(
    childRows
      .map((row) => row.parentBatchId)
      .filter((id): id is string => typeof id === "string"),
  );

  const inputs: ReminderInput[] = rows.map((row) => {
    const locale = (row.settings?.language ?? DEFAULT_LOCALE) as Locale;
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
    return {
      owner: {
        userId: row.user.id,
        locale,
        prefs: prefsFor(row.settings),
      },
      batch,
    };
  });

  const reminders = buildReminderNotifications(inputs, now);
  if (reminders.length === 0) return { reminders: 0, sent: 0, pruned: 0 };

  const userIds = [...new Set(reminders.map((reminder) => reminder.userId))];
  const subscriptions = await loadSubscriptionsForUsers(db, userIds);
  if (subscriptions.length === 0) {
    return { reminders: reminders.length, sent: 0, pruned: 0 };
  }
  const subscriptionsByUser = new Map<string, PushTarget[]>();
  for (const subscription of subscriptions) {
    const list = subscriptionsByUser.get(subscription.userId) ?? [];
    list.push(subscription);
    subscriptionsByUser.set(subscription.userId, list);
  }

  const keys = (await readVapidKeys(env.KV)) ?? (await getOrCreateVapidKeys(env.KV, "", now));

  let sent = 0;
  const gone = new Set<string>();
  for (const reminder of reminders) {
    const targets = subscriptionsByUser.get(reminder.userId) ?? [];
    for (const target of targets) {
      const result = await sendWebPush(keys, target, reminder.notification, { now });
      if (result === "ok") sent += 1;
      else if (result === "gone" && target.id) gone.add(target.id);
    }
  }
  await deleteSubscriptionsByIds(db, [...gone]);
  return { reminders: reminders.length, sent, pruned: gone.size };
}
