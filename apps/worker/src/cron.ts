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
  type ReminderBatch,
  type ReminderPrefs,
} from "./services/reminders.js";
import {
  getOrCreateVapidKeys,
  readVapidKeys,
  sendWebPush,
  type PushTarget,
} from "./services/web-push.js";

/**
 * Cron reminder job (`0 0 * * *` = 08:00 MYT). Due batches are household-scoped: each
 * household member (owner + active members) receives the localized germinate/AB/harvest
 * reminders for the shared garden, subject to their own preferences and locale, on their
 * own subscriptions. Writes no domain rows; prunes 404/410 endpoints.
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
      .where(eq(batches.status, "active")),
    db
      .select({ parentBatchId: batches.parentBatchId })
      .from(batches)
      .where(isNotNull(batches.parentBatchId)),
    db
      .select({ user: users, settings: userSettings })
      .from(users)
      .leftJoin(userSettings, eq(userSettings.userId, users.id)),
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
