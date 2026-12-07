import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  class ApiError extends Error {
    status = 400;
    code = "INVALID_INPUT";
    retryAfterSeconds?: number;
  }
  return {
    testPush: vi.fn(),
    subscribePush: vi.fn(async () => ({ subscribed: true as const })),
    vapidPublicKey: vi.fn(),
    ApiError,
  };
});

vi.mock("@/lib/api", () => ({
  api: {
    testPush: h.testPush,
    subscribePush: h.subscribePush,
    vapidPublicKey: h.vapidPublicKey,
  },
  ApiError: h.ApiError,
}));

import { sendTestPush } from "@/lib/push";

const CURRENT = new Uint8Array(65);
CURRENT[0] = 0x04;
CURRENT.fill(7, 1);
const OLD = new Uint8Array(65);
OLD[0] = 0x04;
OLD.fill(9, 1);
const CURRENT_KEY = Buffer.from(CURRENT).toString("base64url");

function subscription(key: Uint8Array, endpoint = "https://jmt17.google.com/fcm/send/old") {
  const raw = key.slice().buffer;
  return {
    endpoint,
    options: { userVisibleOnly: true, applicationServerKey: raw },
    toJSON: () => ({ endpoint, keys: { p256dh: "p256dh-key", auth: "auth-secret" } }),
    unsubscribe: vi.fn(async () => true),
  };
}

function installBrowser(sub: ReturnType<typeof subscription> | null) {
  const fresh = subscription(CURRENT, "https://jmt17.google.com/fcm/send/new");
  const registration = {
    pushManager: {
      getSubscription: vi.fn(async () => sub),
      subscribe: vi.fn(async () => fresh),
    },
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { getRegistration: vi.fn(async () => registration) },
  });
  Object.defineProperty(window, "PushManager", { configurable: true, value: class PushManager {} });
  Object.defineProperty(window, "Notification", {
    configurable: true,
    value: { permission: "granted" },
  });
  return { registration, fresh };
}

const zero = { sent: 0, registered: 0, failed: 0, gone: 0, stale: 0 };

beforeEach(() => {
  h.testPush.mockReset();
  h.subscribePush.mockReset().mockResolvedValue({ subscribed: true });
  h.vapidPublicKey.mockReset().mockResolvedValue({ publicKey: CURRENT_KEY });
});

describe("push test recovery", () => {
  it("re-registers the browser subscription when the server has no row", async () => {
    const sub = subscription(CURRENT);
    installBrowser(sub);
    h.testPush
      .mockResolvedValueOnce({ ...zero, registered: 0 })
      .mockResolvedValueOnce({ ...zero, sent: 1, registered: 1 });

    const result = await sendTestPush();

    expect(result.sent).toBe(1);
    expect(sub.unsubscribe).not.toHaveBeenCalled();
    expect(h.subscribePush).toHaveBeenCalledWith({
      endpoint: sub.endpoint,
      keys: { p256dh: "p256dh-key", auth: "auth-secret" },
      locale: expect.any(String),
    });
    expect(h.testPush).toHaveBeenCalledTimes(2);
  });

  it("replaces a subscription sealed with an old VAPID key when the server reports stale rows", async () => {
    const sub = subscription(OLD);
    const { registration, fresh } = installBrowser(sub);
    h.testPush
      .mockResolvedValueOnce({ ...zero, stale: 1 })
      .mockResolvedValueOnce({ ...zero, sent: 1, registered: 1 });

    const result = await sendTestPush();

    expect(result.sent).toBe(1);
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(registration.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    });
    expect(h.subscribePush).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: fresh.endpoint }),
    );
  });

  it("replaces a subscription when the key it used differs from the live VAPID key", async () => {
    const sub = subscription(OLD);
    installBrowser(sub);
    h.testPush
      .mockResolvedValueOnce({ ...zero, registered: 1, failed: 1 })
      .mockResolvedValueOnce({ ...zero, sent: 1, registered: 1 });

    const result = await sendTestPush();

    expect(result.sent).toBe(1);
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(h.subscribePush).toHaveBeenCalledTimes(1);
  });

  it("does not churn a valid subscription when the key matches and delivery fails", async () => {
    const sub = subscription(CURRENT);
    installBrowser(sub);
    h.testPush
      .mockResolvedValueOnce({ ...zero, registered: 1, failed: 1 })
      .mockResolvedValueOnce({ ...zero, registered: 1, failed: 1 });

    const result = await sendTestPush();

    expect(result.sent).toBe(0);
    expect(sub.unsubscribe).not.toHaveBeenCalled();
    expect(h.subscribePush).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: sub.endpoint }),
    );
  });

  it("returns the server counts when this browser has no local subscription", async () => {
    installBrowser(null);
    h.testPush.mockResolvedValue({ ...zero, registered: 1, failed: 1 });

    const result = await sendTestPush();

    expect(result).toEqual({ ...zero, registered: 1, failed: 1 });
    expect(h.subscribePush).not.toHaveBeenCalled();
    expect(h.testPush).toHaveBeenCalledTimes(1);
  });
});
