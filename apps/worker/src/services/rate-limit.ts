/**
 * KV fixed-window rate limiting. KV has no atomic increment, so a window is counted
 * with get/modify/put — good enough for the low-volume abuse guard documented in
 * implementation-notes §5 (login/sign-up, 10 requests / 5 minutes).
 */
export interface RateLimitWindow {
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  limited: boolean;
  /** 0 when the request is allowed; seconds until the window resets otherwise. */
  retryAfterSeconds: number;
  remaining: number;
}

export const LOGIN_RATE_LIMIT: RateLimitWindow = { limit: 10, windowSeconds: 5 * 60 };
export const SIGNUP_RATE_LIMIT: RateLimitWindow = { limit: 10, windowSeconds: 5 * 60 };

export interface RateLimitKey {
  /** Stable bucket prefix, e.g. "signin". */
  scope: string;
  /** Client IP address (cf-connecting-ip). */
  ip: string;
  /** Optional discriminator (e.g. the sha-256 hash of a normalised email). */
  subject?: string;
}

export function rateLimitBucketKey(key: RateLimitKey, now: number, windowSeconds: number): string {
  const window = Math.floor(now / (windowSeconds * 1000));
  const subject = key.subject ? `:${key.subject}` : "";
  return `rl:${key.scope}:${key.ip}${subject}:${window}`;
}

/** Minimal KV surface so the limiter is unit-testable with a Map-backed fake. */
export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export async function hitRateLimit(
  kv: KvLike,
  key: RateLimitKey,
  window: RateLimitWindow,
  now: number,
): Promise<RateLimitResult> {
  const bucketKey = rateLimitBucketKey(key, now, window.windowSeconds);
  const current = Number.parseInt((await kv.get(bucketKey)) ?? "0", 10);
  const count = Number.isFinite(current) ? current : 0;
  if (count >= window.limit) {
    const windowEndMs = Math.floor(now / (window.windowSeconds * 1000) + 1) * window.windowSeconds * 1000;
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((windowEndMs - now) / 1000)),
      remaining: 0,
    };
  }
  await kv.put(bucketKey, String(count + 1), {
    expirationTtl: Math.max(60, window.windowSeconds),
  });
  return { limited: false, retryAfterSeconds: 0, remaining: window.limit - (count + 1) };
}
