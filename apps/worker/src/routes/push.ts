import {
  subscribeSchema,
  unsubscribeSchema,
  type SubscribeResponse,
  type TestPushResponse,
  type VapidKeyResponse,
} from "@ponica/shared";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { loadUserSettings } from "../db/config.js";
import { getDb } from "../db/context.js";
import { deleteSubscriptionsByIds, loadSubscriptions } from "../db/queries.js";
import { pushSubscriptions } from "../db/schema.js";
import type { AppEnv } from "../env.js";
import { nowOf, readBody, requireUser } from "../lib/http.js";
import { testNotification } from "../services/reminders.js";
import { getOrCreateVapidKeys, sendWebPush } from "../services/web-push.js";

export const pushRoutes = new Hono<AppEnv>();

pushRoutes.get("/vapid-public-key", async (c) => {
  // Everything except /api/version is authenticated, including the push key.
  requireUser(c);
  const keys = await getOrCreateVapidKeys(c.env.KV, c.req.url, nowOf(c));
  const body: VapidKeyResponse = { publicKey: keys.publicKey };
  return c.json(body);
});

pushRoutes.post("/subscribe", async (c) => {
  const now = nowOf(c);
  const user = requireUser(c);
  const input = await readBody(c, subscribeSchema);
  const db = getDb(c.env.DB);
  await db
    .insert(pushSubscriptions)
    .values({
      id: crypto.randomUUID(),
      userId: user.id,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      locale: input.locale,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        userId: user.id,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        locale: input.locale,
        updatedAt: now,
      },
    });
  const body: SubscribeResponse = { subscribed: true };
  return c.json(body);
});

pushRoutes.delete("/subscribe", async (c) => {
  const user = requireUser(c);
  const input = await readBody(c, unsubscribeSchema);
  const db = getDb(c.env.DB);
  await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.endpoint, input.endpoint), eq(pushSubscriptions.userId, user.id)));
  return c.body(null, 204);
});

pushRoutes.post("/test", async (c) => {
  const now = nowOf(c);
  const user = requireUser(c);
  const db = getDb(c.env.DB);
  const [settings, subscriptions] = await Promise.all([
    loadUserSettings(db, user.id),
    loadSubscriptions(db, user.id),
  ]);
  if (subscriptions.length === 0) {
    const body: TestPushResponse = { sent: 0 };
    return c.json(body);
  }
  const keys = await getOrCreateVapidKeys(c.env.KV, c.req.url, now);
  const payload = testNotification(settings.language);
  let sent = 0;
  const gone: string[] = [];
  for (const subscription of subscriptions) {
    const result = await sendWebPush(keys, subscription, payload, { now, urgency: "normal" });
    if (result === "ok") sent += 1;
    else if (result === "gone") gone.push(subscription.id);
  }
  await deleteSubscriptionsByIds(db, gone);
  const body: TestPushResponse = { sent };
  return c.json(body);
});
