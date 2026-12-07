import { describe, expect, it } from "vitest";
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  PUSH_ENDPOINT_MAX_LENGTH,
  PUSH_SUBSCRIPTION_CONFLICT_MESSAGE,
  isAllowedPushEndpoint,
  isAllowedPushHost,
  pushSubscriptionClaimFor,
  validatePushEndpoint,
} from "./push-endpoint.js";

describe("push endpoint allowlist", () => {
  it("accepts the official browser push services (including their subdomains)", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc123",
      "https://jmt17.google.com/fcm/send/abc123",
      "https://android.googleapis.com/gcm/send/legacy-token",
      "https://updates.push.services.mozilla.com/wpush/v2/token",
      "https://web.push.apple.com/QGVsbG8",
      "https://wns2-abc.notify.windows.com/w/?token=xyz",
      "https://fcm.googleapis.com:443/fcm/send/abc123",
    ]) {
      const result = validatePushEndpoint(endpoint);
      expect(result.ok, endpoint).toBe(true);
      if (result.ok) expect(result.url.protocol).toBe("https:");
      expect(isAllowedPushEndpoint(endpoint)).toBe(true);
    }
  });

  it("rejects non-https, credential-bearing, odd-port and non-service endpoints", () => {
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://user:pass@fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      "https://evil.example/fcm/send/abc",
      "https://fcm.googleapis.com.evil.example/fcm/send/abc",
      "https://evilfcm.googleapis.com/fcm/send/abc",
      "https://jmt17.google.com.evil.example/fcm/send/abc",
      "https://evil-jmt17.google.com/fcm/send/abc",
      "https://www.google.com/fcm/send/abc",
      "https://jmt.google.com/fcm/send/abc",
      "https://fcm.googleapis.com",
      "https://fcm.googleapis.com/",
    ]) {
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(false);
    }
  });

  it("rejects IP literals, loopback names and malformed input", () => {
    for (const endpoint of [
      "https://127.0.0.1/fcm/send/abc",
      "https://127.1/fcm/send/abc",
      "https://2130706433/fcm/send/abc",
      "https://[::1]/fcm/send/abc",
      "https://localhost/fcm/send/abc",
      "https://push.localhost/fcm/send/abc",
      "not a url",
      "",
    ]) {
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(false);
    }
    expect(isAllowedPushEndpoint(undefined)).toBe(false);
    expect(isAllowedPushEndpoint(42)).toBe(false);
  });

  it("enforces the documented length ceiling", () => {
    const longPath = "a".repeat(PUSH_ENDPOINT_MAX_LENGTH);
    expect(isAllowedPushEndpoint(`https://fcm.googleapis.com/${longPath}`)).toBe(false);
    const validation = validatePushEndpoint(`https://fcm.googleapis.com/${longPath}`);
    expect(validation.ok).toBe(false);
    if (!validation.ok) expect(validation.message).toContain(String(PUSH_ENDPOINT_MAX_LENGTH));
  });

  it("matches hosts exactly or as subdomains only", () => {
    expect(isAllowedPushHost("fcm.googleapis.com")).toBe(true);
    expect(isAllowedPushHost("fcm.googleapis.com.")).toBe(true);
    expect(isAllowedPushHost("jmt17.google.com")).toBe(true);
    expect(isAllowedPushHost("jmt17.google.com.")).toBe(true);
    expect(isAllowedPushHost("jmt17.google.com.evil.example")).toBe(false);
    expect(isAllowedPushHost("www.google.com")).toBe(false);
    expect(isAllowedPushHost("notify.windows.com")).toBe(true);
    expect(isAllowedPushHost("push.services.mozilla.com")).toBe(true);
    expect(isAllowedPushHost("notify.windows.com.evil.example")).toBe(false);
    expect(isAllowedPushHost("unotify.windows.com")).toBe(false);
  });
});

describe("push subscription rebind guard", () => {
  it("inserts a new endpoint and updates the caller's own row", () => {
    expect(pushSubscriptionClaimFor(null, "user-1")).toBe("insert");
    expect(pushSubscriptionClaimFor(undefined, "user-1")).toBe("insert");
    expect(pushSubscriptionClaimFor("user-1", "user-1")).toBe("update");
  });

  it("reports a conflict when the endpoint belongs to another account", () => {
    expect(pushSubscriptionClaimFor("user-2", "user-1")).toBe("conflict");
    expect(PUSH_SUBSCRIPTION_CONFLICT_MESSAGE.toLowerCase()).toContain("another account");
    expect(PUSH_SUBSCRIPTION_CONFLICT_MESSAGE).not.toContain("user-");
  });

  it("keeps the per-account device cap documented at 10", () => {
    expect(MAX_PUSH_SUBSCRIPTIONS_PER_USER).toBe(10);
  });
});
