import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../db/context.js";
import {
  countPushSubscriptions,
  deleteSubscriptionsByIds,
  findPushSubscriptionByEndpoint,
  loadSubscriptions,
  updatePushSubscriptionForUser,
} from "../db/queries.js";
import type { AppEnv, AuthUser } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { MAX_PUSH_SUBSCRIPTIONS_PER_USER } from "../lib/push-endpoint.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { getOrCreateVapidKeys, sendWebPush } from "../services/web-push.js";
import { pushRoutes } from "./push.js";

vi.mock("../db/config.js", () => ({
  loadUserSettings: vi.fn(async () => ({
    language: "ms",
    theme: "system",
    pushGerminate: true,
    pushAb: true,
    pushHarvest: true,
  })),
}));

vi.mock("../db/context.js", () => ({ getDb: vi.fn() }));

vi.mock("../db/queries.js", () => ({
  countPushSubscriptions: vi.fn(),
  deleteSubscriptionsByIds: vi.fn(),
  findPushSubscriptionByEndpoint: vi.fn(),
  isUniqueConstraintError: (error: unknown) =>
    error instanceof Error && error.message.includes("UNIQUE constraint failed"),
  loadSubscriptions: vi.fn(async () => []),
  updatePushSubscriptionForUser: vi.fn(),
}));

vi.mock("../services/rate-limit.js", () => ({
  enforceRateLimit: vi.fn(async () => {}),
  PUSH_TEST_RATE_LIMIT: { limit: 5, windowSeconds: 60 },
}));

vi.mock("../services/web-push.js", () => ({
  getOrCreateVapidKeys: vi.fn(async () => ({
    publicKey: "public-key",
    privateKeyJwk: {},
    subject: "mailto:admin@ponica.test",
    createdAt: 0,
  })),
  sendWebPush: vi.fn(async () => "ok"),
}));

const NOW = Date.UTC(2027, 4, 20, 2, 0, 0);
const USER: AuthUser = {
  id: "user-1",
  email: "user@ponica.test",
  name: null,
  isOwner: true,
  status: "active",
  createdAt: 0,
};
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";

interface FakeDb {
  db: unknown;
  inserted: unknown[];
}

function fakeDb(overrides: { insertThrows?: Error } = {}): FakeDb {
  const inserted: unknown[] = [];
  return {
    inserted,
    db: {
      insert: () => ({
        values: async (values: unknown) => {
          if (overrides.insertThrows) throw overrides.insertThrows;
          inserted.push(values);
        },
      }),
      delete: () => ({
        where: () => ({
          run: async () => ({ meta: { changes: 1 } }),
        }),
      }),
    },
  };
}

function mountedApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("now", NOW);
    c.set("user", USER);
    c.set("dataUserId", USER.id);
    await next();
  });
  app.route("/api/push", pushRoutes);
  app.onError((error, c) => {
    if (error instanceof ApiError) {
      if (error.retryAfterSeconds !== undefined) {
        c.header("retry-after", String(error.retryAfterSeconds));
      }
      return c.json({ error: { code: error.code, message: error.message } }, error.status as 400);
    }
    return c.json({ error: { code: "INTERNAL", message: "Something went wrong." } }, 500);
  });
  return app;
}

const ENV = {
  DB: {} as D1Database,
  PHOTOS: {} as R2Bucket,
  KV: {} as KVNamespace,
  ASSETS: {} as Fetcher,
  AI: {} as Ai,
  APP_VERSION: "1.0.0",
  AI_VISION_MODEL: "@cf/test/model",
  UPSTREAM_REPO: "owner/repo",
} as unknown as AppEnv["Bindings"];

function subscribeRequest(body: unknown = { endpoint: ENDPOINT, keys: { p256dh: "key", auth: "auth" }, locale: "ms" }) {
  return mountedApp().request(
    "https://ponica.test/api/push/subscribe",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    ENV,
  );
}

beforeEach(() => {
  vi.mocked(enforceRateLimit).mockReset().mockResolvedValue(undefined);
  vi.mocked(findPushSubscriptionByEndpoint).mockReset().mockResolvedValue(null);
  vi.mocked(countPushSubscriptions).mockReset().mockResolvedValue(0);
  vi.mocked(updatePushSubscriptionForUser).mockReset().mockResolvedValue(true);
  vi.mocked(deleteSubscriptionsByIds).mockReset().mockResolvedValue(undefined);
  vi.mocked(loadSubscriptions).mockReset().mockResolvedValue([]);
  vi.mocked(sendWebPush).mockReset().mockResolvedValue("ok");
  vi.mocked(getOrCreateVapidKeys).mockClear();
  const db = fakeDb();
  vi.mocked(getDb).mockReturnValue(db.db as never);
});

describe("POST /api/push/subscribe", () => {
  it("stores a new allowlisted endpoint for the caller", async () => {
    const db = fakeDb();
    vi.mocked(getDb).mockReturnValue(db.db as never);

    const response = await subscribeRequest();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ subscribed: true });
    const subscriptionRows = db.inserted.filter(
      (value) => value !== null && typeof value === "object" && "endpoint" in value,
    );
    expect(subscriptionRows).toHaveLength(1);
    expect(subscriptionRows[0]).toMatchObject({ userId: USER.id, endpoint: ENDPOINT });
    expect(updatePushSubscriptionForUser).not.toHaveBeenCalled();
    expect(enforceRateLimit).toHaveBeenCalledWith(
      ENV.DB,
      { scope: "push-subscribe", ip: USER.id },
      expect.objectContaining({ limit: 20 }),
      NOW,
    );
  });

  it("rejects an endpoint outside the push-service allowlist before touching the database", async () => {
    const db = fakeDb();
    vi.mocked(getDb).mockReturnValue(db.db as never);

    const response = await subscribeRequest({
      endpoint: "https://evil.example/fcm/send/abc",
      keys: { p256dh: "key", auth: "auth" },
      locale: "ms",
    });

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("INVALID_INPUT");
    expect(body.error.message).toContain("supported push service");
    expect(findPushSubscriptionByEndpoint).not.toHaveBeenCalled();
    expect(db.inserted).toHaveLength(0);
  });

  it("updates the caller's own stored row instead of inserting a duplicate", async () => {
    vi.mocked(findPushSubscriptionByEndpoint).mockResolvedValue({
      id: "sub-1",
      userId: USER.id,
      endpoint: ENDPOINT,
      p256dh: "old",
      auth: "old",
      locale: "ms",
      createdAt: 1,
      updatedAt: 1,
    });

    const response = await subscribeRequest();

    expect(response.status).toBe(200);
    expect(updatePushSubscriptionForUser).toHaveBeenCalledWith(
      expect.anything(),
      ENDPOINT,
      USER.id,
      { p256dh: "key", auth: "auth", locale: "ms" },
      NOW,
    );
  });

  it("refuses to rebind an endpoint owned by another account (409, no owner revealed)", async () => {
    vi.mocked(findPushSubscriptionByEndpoint).mockResolvedValue({
      id: "sub-2",
      userId: "other-user",
      endpoint: ENDPOINT,
      p256dh: "old",
      auth: "old",
      locale: "ms",
      createdAt: 1,
      updatedAt: 1,
    });

    const response = await subscribeRequest();

    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.message).toContain("another account");
    expect(JSON.stringify(body)).not.toContain("other-user");
    expect(updatePushSubscriptionForUser).not.toHaveBeenCalled();
  });

  it("enforces the per-account device cap on new endpoints", async () => {
    vi.mocked(countPushSubscriptions).mockResolvedValue(MAX_PUSH_SUBSCRIPTIONS_PER_USER);

    const response = await subscribeRequest();

    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toContain(String(MAX_PUSH_SUBSCRIPTIONS_PER_USER));
  });

  it("maps a lost insert race to the same 409 when another account won", async () => {
    const db = fakeDb({ insertThrows: new Error("D1_ERROR: UNIQUE constraint failed: push_subscriptions.endpoint") });
    vi.mocked(getDb).mockReturnValue(db.db as never);
    vi.mocked(findPushSubscriptionByEndpoint)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "sub-3",
        userId: "other-user",
        endpoint: ENDPOINT,
        p256dh: "old",
        auth: "old",
        locale: "ms",
        createdAt: 1,
        updatedAt: 1,
      });

    const response = await subscribeRequest();

    expect(response.status).toBe(409);
    expect(JSON.stringify(await response.json())).toContain("another account");
  });
});

describe("POST /api/push/test", () => {
  it("is rate limited per account before sending", async () => {
    vi.mocked(enforceRateLimit).mockRejectedValue(
      new ApiError("RATE_LIMITED", "Too many attempts. Try again later.", 429, 42),
    );

    const response = await mountedApp().request(
      "https://ponica.test/api/push/test",
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      ENV,
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect(sendWebPush).not.toHaveBeenCalled();
  });

  it("sends to every device and prunes gone subscriptions", async () => {
    vi.mocked(loadSubscriptions).mockResolvedValue([
      { id: "sub-a", userId: USER.id, endpoint: ENDPOINT, p256dh: "k", auth: "a", locale: "ms", createdAt: 1, updatedAt: 1 },
      { id: "sub-b", userId: USER.id, endpoint: ENDPOINT, p256dh: "k", auth: "a", locale: "ms", createdAt: 1, updatedAt: 1 },
    ]);
    vi.mocked(sendWebPush)
      .mockResolvedValueOnce("ok")
      .mockResolvedValueOnce("gone");

    const response = await mountedApp().request(
      "https://ponica.test/api/push/test",
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      ENV,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: 1, registered: 2, failed: 0, gone: 1, stale: 0 });
    expect(deleteSubscriptionsByIds).toHaveBeenCalledWith(expect.anything(), ["sub-b"]);
    // The server-side allowlist runs again before any outbound send.
    expect(sendWebPush).toHaveBeenCalledTimes(2);
  });

  it("reports a registered device the push service rejected instead of pretending there is none", async () => {
    vi.mocked(loadSubscriptions).mockResolvedValue([
      { id: "sub-a", userId: USER.id, endpoint: ENDPOINT, p256dh: "k", auth: "a", locale: "ms", createdAt: 1, updatedAt: 1 },
      { id: "sub-b", userId: USER.id, endpoint: ENDPOINT, p256dh: "k", auth: "a", locale: "ms", createdAt: 1, updatedAt: 1 },
    ]);
    vi.mocked(sendWebPush).mockResolvedValue("auth");

    const response = await mountedApp().request(
      "https://ponica.test/api/push/test",
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      ENV,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      sent: 0,
      registered: 2,
      failed: 2,
      gone: 0,
      stale: 0,
    });
    expect(deleteSubscriptionsByIds).not.toHaveBeenCalled();
  });

  it("prunes rows that predate the current VAPID keypair and reports them as stale", async () => {
    vi.mocked(getOrCreateVapidKeys).mockResolvedValue({
      publicKey: "public-key",
      privateKeyJwk: {} as JsonWebKey,
      subject: "mailto:admin@ponica.test",
      createdAt: 1_000,
    });
    vi.mocked(loadSubscriptions).mockResolvedValue([
      { id: "old", userId: USER.id, endpoint: ENDPOINT, p256dh: "k", auth: "a", locale: "ms", createdAt: 500, updatedAt: 500 },
      { id: "new", userId: USER.id, endpoint: ENDPOINT, p256dh: "k", auth: "a", locale: "ms", createdAt: 1_500, updatedAt: 1_500 },
    ]);

    const response = await mountedApp().request(
      "https://ponica.test/api/push/test",
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      ENV,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      sent: 1,
      registered: 1,
      failed: 0,
      gone: 0,
      stale: 1,
    });
    expect(deleteSubscriptionsByIds).toHaveBeenCalledWith(expect.anything(), ["old"]);
    expect(sendWebPush).toHaveBeenCalledTimes(1);
  });

  it("returns the full zero shape when the account has no device", async () => {
    const response = await mountedApp().request(
      "https://ponica.test/api/push/test",
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      ENV,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      sent: 0,
      registered: 0,
      failed: 0,
      gone: 0,
      stale: 0,
    });
    expect(getOrCreateVapidKeys).not.toHaveBeenCalled();
  });
});
