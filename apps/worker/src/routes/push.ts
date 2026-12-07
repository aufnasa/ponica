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
import {
  countPushSubscriptions,
  deleteSubscriptionsByIds,
  findPushSubscriptionByEndpoint,
  isUniqueConstraintError,
  loadSubscriptions,
  updatePushSubscriptionForUser,
} from "../db/queries.js";
import { pushSubscriptions } from "../db/schema.js";
import type { AppEnv } from "../env.js";
import { auditEvent } from "../lib/audit.js";
import { ApiError } from "../lib/api-error.js";
import { clientIp, nowOf, readBody, requireUser } from "../lib/http.js";
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  PUSH_SUBSCRIPTION_CONFLICT_MESSAGE,
  pushSubscriptionClaimFor,
  validatePushEndpoint,
} from "../lib/push-endpoint.js";
import { PUSH_TEST_RATE_LIMIT, enforceRateLimit } from "../services/rate-limit.js";
import { testNotification } from "../services/reminders.js";
import { getOrCreateVapidKeys, sendWebPush } from "../services/web-push.js";

export const pushRoutes = new Hono<AppEnv>();

/**
 * Subscribing is a cheap local write, but repeated re-registration is still bounded.
 * Authenticated scopes key on the stable account id (rate-limit `ip` is "caller key").
 */
const PUSH_SUBSCRIBE_RATE_LIMIT = { limit: 20, windowSeconds: 60 * 60 };

/** Cross-account endpoint rebind: 409 without naming the existing owner. */
function rebindConflict(): ApiError {
  return new ApiError("INVALID_INPUT", PUSH_SUBSCRIPTION_CONFLICT_MESSAGE, 409);
}

function subscriptionLimitReached(): ApiError {
  return new ApiError(
    "INVALID_INPUT",
    `Push notifications can be enabled on at most ${MAX_PUSH_SUBSCRIPTIONS_PER_USER} devices. Remove one before adding another.`,
    409,
  );
}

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
  // Bound re-registration before parsing the body so a noisy client cannot use the
  // endpoint as free work. Authenticated scopes key on the stable account id.
  await enforceRateLimit(
    c.env.DB,
    { scope: "push-subscribe", ip: user.id },
    PUSH_SUBSCRIBE_RATE_LIMIT,
    now,
  );
  const input = await readBody(c, subscribeSchema);
  // Strict allowlist: the endpoint becomes an outbound fetch target later, so it is only
  // stored when it points at a known official browser push service.
  const endpoint = validatePushEndpoint(input.endpoint);
  if (!endpoint.ok) {
    throw new ApiError("INVALID_INPUT", endpoint.message, 400);
  }

  const db = getDb(c.env.DB);
  const keys = { p256dh: input.keys.p256dh, auth: input.keys.auth, locale: input.locale };

  /**
   * Update an existing row only when it already belongs to the caller. A row owned by
   * another account is a 409 (never reassigned, never explained).
   */
  const claimExisting = async (): Promise<boolean> => {
    const existing = await findPushSubscriptionByEndpoint(db, input.endpoint);
    const claim = pushSubscriptionClaimFor(existing?.userId, user.id);
    if (claim === "conflict") throw rebindConflict();
    if (claim === "insert") return false;
    return updatePushSubscriptionForUser(db, input.endpoint, user.id, keys, now);
  };

  let claimed = false;
  for (let attempt = 0; attempt < 2 && !claimed; attempt += 1) {
    if (await claimExisting()) {
      claimed = true;
      break;
    }
    // No row for this endpoint yet: enforce the per-account device cap, then insert. A
    // racing insert (same or different account) hits the endpoint unique index.
    if ((await countPushSubscriptions(db, user.id)) >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
      throw subscriptionLimitReached();
    }
    try {
      await db.insert(pushSubscriptions).values({
        id: crypto.randomUUID(),
        userId: user.id,
        endpoint: input.endpoint,
        ...keys,
        createdAt: now,
        updatedAt: now,
      });
      claimed = true;
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      // Lost a race: re-read and either update our own row or report the conflict. If the
      // row vanished again, the loop retries the claim once before failing.
      const raced = await findPushSubscriptionByEndpoint(db, input.endpoint);
      if (pushSubscriptionClaimFor(raced?.userId, user.id) === "conflict") {
        throw rebindConflict();
      }
      if (raced && (await updatePushSubscriptionForUser(db, input.endpoint, user.id, keys, now))) {
        claimed = true;
      }
    }
  }
  if (!claimed) throw new ApiError("INTERNAL", "Push subscription could not be saved.", 500);

  await auditEvent(db, { event: "push.subscribed", userId: user.id, ip: clientIp(c) }, now);
  const body: SubscribeResponse = { subscribed: true };
  return c.json(body);
});

pushRoutes.delete("/subscribe", async (c) => {
  const now = nowOf(c);
  const user = requireUser(c);
  const input = await readBody(c, unsubscribeSchema);
  const db = getDb(c.env.DB);
  const deleted = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.endpoint, input.endpoint), eq(pushSubscriptions.userId, user.id)))
    .run();
  // Only audit an actual unsubscribe (idempotent repeats must not write audit rows).
  if (Number(deleted.meta?.changes ?? 0) > 0) {
    await auditEvent(db, { event: "push.unsubscribed", userId: user.id, ip: clientIp(c) }, now);
  }
  return c.body(null, 204);
});

pushRoutes.post("/test", async (c) => {
  const now = nowOf(c);
  const user = requireUser(c);
  // Bounds the outbound fan-out: a test push reaches every stored device of the account.
  await enforceRateLimit(c.env.DB, { scope: "push-test", ip: user.id }, PUSH_TEST_RATE_LIMIT, now);
  const db = getDb(c.env.DB);
  const [settings, subscriptions] = await Promise.all([
    loadUserSettings(db, user.id),
    loadSubscriptions(db, user.id),
  ]);
  if (subscriptions.length === 0) {
    const body: TestPushResponse = { sent: 0, registered: 0, failed: 0, gone: 0, stale: 0 };
    return c.json(body);
  }
  const keys = await getOrCreateVapidKeys(c.env.KV, c.req.url, now);
  // A subscription created before the current VAPID keypair cannot have been sealed with
  // it, so it can never deliver. This is the signature of a regenerated KV keypair; prune
  // it and report it separately so the client can re-subscribe instead of guessing.
  const stale = subscriptions.filter((subscription) => subscription.createdAt < keys.createdAt);
  const live = subscriptions.filter((subscription) => subscription.createdAt >= keys.createdAt);
  if (stale.length > 0) {
    await deleteSubscriptionsByIds(db, stale.map((subscription) => subscription.id));
    console.error("push test: pruned subscriptions predating the VAPID keypair", stale.length);
  }
  const payload = testNotification(settings.language);
  let sent = 0;
  let failed = 0;
  const gone: string[] = [];
  for (const subscription of live) {
    // sendWebPush re-validates the endpoint allowlist before any network call, so a
    // legacy/tampered row simply fails and is never fetched.
    const result = await sendWebPush(keys, subscription, payload, { now, urgency: "normal" });
    if (result === "ok") sent += 1;
    else if (result === "gone") gone.push(subscription.id);
    else {
      failed += 1;
      // `auth` (401/403) is almost always a VAPID key mismatch; log the class so a
      // `wrangler tail` shows it without exposing endpoints or keys.
      console.error("push test: delivery failed", subscription.id, result);
    }
  }
  if (gone.length > 0) await deleteSubscriptionsByIds(db, gone);
  const body: TestPushResponse = {
    sent,
    registered: live.length,
    failed,
    gone: gone.length,
    stale: stale.length,
  };
  return c.json(body);
});
