import { describe, expect, it } from "vitest";
import {
  LOGIN_RATE_LIMIT,
  hitRateLimit,
  rateLimitBucketKey,
  type RateLimitStore,
} from "./rate-limit.js";

const NOW = Date.UTC(2027, 0, 12, 2, 0, 0);

/** In-memory stand-in for the D1 atomic counter (single-threaded test execution). */
class MemoryStore implements RateLimitStore {
  rows = new Map<string, { count: number; windowEnd: number }>();

  async increment(bucket: string, windowEnd: number, now: number): Promise<{ count: number }> {
    const current = this.rows.get(bucket);
    const count = !current || current.windowEnd <= now ? 1 : current.count + 1;
    this.rows.set(bucket, { count, windowEnd });
    return { count };
  }
}

describe("D1 rate limiting", () => {
  it("allows 10 attempts per window and then reports retryAfterSeconds", async () => {
    const store = new MemoryStore();
    const key = { scope: "signin", ip: "203.0.113.5", subject: "hash" };
    for (let attempt = 0; attempt < LOGIN_RATE_LIMIT.limit; attempt += 1) {
      const result = await hitRateLimit(store, key, LOGIN_RATE_LIMIT, NOW);
      expect(result.limited).toBe(false);
    }
    const blocked = await hitRateLimit(store, key, LOGIN_RATE_LIMIT, NOW);
    expect(blocked.limited).toBe(true);
    expect(blocked.retryAfterSeconds).toBe(300);
  });

  it("buckets separate subjects and IPs independently", async () => {
    const store = new MemoryStore();
    await hitRateLimit(store, { scope: "signin", ip: "1.1.1.1", subject: "a" }, LOGIN_RATE_LIMIT, NOW);
    const otherSubject = await hitRateLimit(
      store,
      { scope: "signin", ip: "1.1.1.1", subject: "b" },
      LOGIN_RATE_LIMIT,
      NOW,
    );
    const otherIp = await hitRateLimit(
      store,
      { scope: "signin", ip: "2.2.2.2", subject: "a" },
      LOGIN_RATE_LIMIT,
      NOW,
    );
    expect(otherSubject.limited).toBe(false);
    expect(otherIp.limited).toBe(false);
  });

  it("resets when the 5-minute window rolls over", async () => {
    const store = new MemoryStore();
    const key = { scope: "signin", ip: "1.1.1.1", subject: "a" };
    for (let attempt = 0; attempt < LOGIN_RATE_LIMIT.limit; attempt += 1) {
      await hitRateLimit(store, key, LOGIN_RATE_LIMIT, NOW);
    }
    const blocked = await hitRateLimit(store, key, LOGIN_RATE_LIMIT, NOW);
    expect(blocked.limited).toBe(true);
    const nextWindow = await hitRateLimit(store, key, LOGIN_RATE_LIMIT, NOW + 300_000);
    expect(nextWindow.limited).toBe(false);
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
