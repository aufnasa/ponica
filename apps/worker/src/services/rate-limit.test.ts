import { describe, expect, it } from "vitest";
import {
  LOGIN_RATE_LIMIT,
  hitRateLimit,
  rateLimitBucketKey,
  type KvLike,
} from "./rate-limit.js";

const NOW = Date.UTC(2027, 0, 12, 2, 0, 0);

class MemoryKv implements KvLike {
  store = new Map<string, string>();
  ttls: number[] = [];

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    this.store.set(key, value);
    if (options?.expirationTtl !== undefined) this.ttls.push(options.expirationTtl);
  }
}

describe("KV rate limiting", () => {
  it("allows 10 attempts per window and then reports retryAfterSeconds", async () => {
    const kv = new MemoryKv();
    const key = { scope: "signin", ip: "203.0.113.5", subject: "hash" };
    for (let attempt = 0; attempt < LOGIN_RATE_LIMIT.limit; attempt += 1) {
      const result = await hitRateLimit(kv, key, LOGIN_RATE_LIMIT, NOW);
      expect(result.limited).toBe(false);
    }
    const blocked = await hitRateLimit(kv, key, LOGIN_RATE_LIMIT, NOW);
    expect(blocked.limited).toBe(true);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(LOGIN_RATE_LIMIT.windowSeconds);
    // Windows are 5 minutes so retry is at most 5 minutes from now.
    expect(blocked.retryAfterSeconds).toBe(300);
  });

  it("buckets separate subjects and IPs independently", async () => {
    const kv = new MemoryKv();
    await hitRateLimit(kv, { scope: "signin", ip: "1.1.1.1", subject: "a" }, LOGIN_RATE_LIMIT, NOW);
    const otherSubject = await hitRateLimit(
      kv,
      { scope: "signin", ip: "1.1.1.1", subject: "b" },
      LOGIN_RATE_LIMIT,
      NOW,
    );
    const otherIp = await hitRateLimit(
      kv,
      { scope: "signin", ip: "2.2.2.2", subject: "a" },
      LOGIN_RATE_LIMIT,
      NOW,
    );
    expect(otherSubject.limited).toBe(false);
    expect(otherIp.limited).toBe(false);
  });

  it("resets when the 5-minute window rolls over", async () => {
    const kv = new MemoryKv();
    const key = { scope: "signin", ip: "1.1.1.1", subject: "a" };
    for (let attempt = 0; attempt < LOGIN_RATE_LIMIT.limit; attempt += 1) {
      await hitRateLimit(kv, key, LOGIN_RATE_LIMIT, NOW);
    }
    const blocked = await hitRateLimit(kv, key, LOGIN_RATE_LIMIT, NOW);
    expect(blocked.limited).toBe(true);
    const nextWindow = await hitRateLimit(kv, key, LOGIN_RATE_LIMIT, NOW + 300_000);
    expect(nextWindow.limited).toBe(false);
  });

  it("sets a KV TTL that covers the window", async () => {
    const kv = new MemoryKv();
    await hitRateLimit(kv, { scope: "signup", ip: "1.1.1.1" }, LOGIN_RATE_LIMIT, NOW);
    expect(kv.ttls[0]).toBe(300);
  });

  it("has stable bucket keys", () => {
    expect(rateLimitBucketKey({ scope: "signin", ip: "ip", subject: "s" }, NOW, 300)).toMatch(
      /^rl:signin:ip:s:\d+$/,
    );
    expect(rateLimitBucketKey({ scope: "signup", ip: "ip" }, NOW, 300)).toMatch(
      /^rl:signup:ip:\d+$/,
    );
  });
});
