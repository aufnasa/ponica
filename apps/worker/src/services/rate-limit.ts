/**
 * Fixed-window attempt limiting backed by D1.
 *
 * Workers KV has no atomic increment or compare-and-swap, so the previous implementation
 * (get → compare → put) lost updates under concurrent requests. D1 serialises writes and
 * supports `UPSERT … RETURNING`, so one statement both increments and reports the window
 * count. Each bucket row is `(bucket, count, window_end)`; the window end is stored in
 * absolute epoch milliseconds so a request that spans a window boundary resets cleanly.
 */
import { ApiError } from "../lib/api-error.js";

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

/** Per IP + e-mail bucket. The documented login bound. */
export const LOGIN_RATE_LIMIT: RateLimitWindow = { limit: 10, windowSeconds: 5 * 60 };
/** Aggregate per-IP bucket, so one caller cannot rotate e-mail subjects for free. */
export const AUTH_IP_RATE_LIMIT: RateLimitWindow = { limit: 60, windowSeconds: 5 * 60 };
export const SIGNUP_RATE_LIMIT: RateLimitWindow = { limit: 10, windowSeconds: 5 * 60 };
/** AI vision calls are the metered, paid upstream; keep one household member bounded. */
export const AI_SCAN_RATE_LIMIT: RateLimitWindow = { limit: 30, windowSeconds: 5 * 60 };
/** Owners can self-test push repeatedly; bound the outbound fan-out. */
export const PUSH_TEST_RATE_LIMIT: RateLimitWindow = { limit: 5, windowSeconds: 60 };

export interface RateLimitKey {
  /** Stable bucket prefix, e.g. "signin". */
  scope: string;
  /** Client IP address, or a stable account id for per-user scopes. */
  ip: string;
  /** Optional discriminator (e.g. the sha-256 hash of a normalised email). */
  subject?: string;
}

export function rateLimitBucketKey(key: RateLimitKey, now: number, windowSeconds: number): string {
  const window = Math.floor(now / (windowSeconds * 1000));
  const subject = key.subject ? `:${key.subject}` : "";
  return `rl:${key.scope}:${key.ip}${subject}:${window}`;
}

/** Minimal storage surface so the limiter is unit-testable without D1. */
export interface RateLimitStore {
  increment(bucket: string, windowEnd: number, now: number): Promise<{ count: number }>;
}

/**
 * D1-backed store. One statement per bucket: insert a fresh window or increment the
 * existing one (resetting when it has expired), then return the resulting count.
 */
export function d1RateLimitStore(db: D1Database): RateLimitStore {
  return {
    async increment(bucket, windowEnd, now) {
      const row = await db
        .prepare(
          `INSERT INTO rate_limits (bucket, count, window_end) VALUES (?, 1, ?)
           ON CONFLICT(bucket) DO UPDATE SET
             count = CASE WHEN rate_limits.window_end <= ? THEN 1 ELSE rate_limits.count + 1 END,
             window_end = CASE WHEN rate_limits.window_end <= ? THEN ? ELSE rate_limits.window_end END
           RETURNING count`,
        )
        .bind(bucket, windowEnd, now, now, windowEnd)
        .first<{ count: number }>();
      return { count: Number(row?.count ?? 1) };
    },
  };
}

function retryAfterFor(now: number, window: RateLimitWindow): number {
  const windowEndMs = Math.floor(now / (window.windowSeconds * 1000) + 1) * window.windowSeconds * 1000;
  return Math.max(1, Math.ceil((windowEndMs - now) / 1000));
}

export async function hitRateLimit(
  store: RateLimitStore,
  key: RateLimitKey,
  window: RateLimitWindow,
  now: number,
): Promise<RateLimitResult> {
  const bucketKey = rateLimitBucketKey(key, now, window.windowSeconds);
  const windowEnd = Math.floor(now / (window.windowSeconds * 1000) + 1) * window.windowSeconds * 1000;
  const { count } = await store.increment(bucketKey, windowEnd, now);
  if (count > window.limit) {
    return { limited: true, retryAfterSeconds: retryAfterFor(now, window), remaining: 0 };
  }
  return { limited: false, retryAfterSeconds: 0, remaining: Math.max(0, window.limit - count) };
}

/** Throw the documented 429 envelope when the supplied window is exhausted. */
export async function enforceRateLimit(
  db: D1Database,
  key: RateLimitKey,
  window: RateLimitWindow,
  now: number,
): Promise<void> {
  const result = await hitRateLimit(d1RateLimitStore(db), key, window, now);
  if (result.limited) {
    throw new ApiError(
      "RATE_LIMITED",
      "Too many attempts. Try again later.",
      429,
      result.retryAfterSeconds,
    );
  }
}

/**
 * Login-class limiter: the per-IP+e-mail bucket bounds attempts against one account while
 * the aggregate per-IP bucket bounds rotating e-mail subjects from one caller.
 */
export async function enforceAuthRateLimit(
  db: D1Database,
  key: Required<Pick<RateLimitKey, "scope" | "ip" | "subject">>,
  now: number,
): Promise<void> {
  const store = d1RateLimitStore(db);
  const subject = await hitRateLimit(store, key, LOGIN_RATE_LIMIT, now);
  if (subject.limited) {
    throw new ApiError(
      "RATE_LIMITED",
      "Too many attempts. Try again later.",
      429,
      subject.retryAfterSeconds,
    );
  }
  const aggregate = await hitRateLimit(
    store,
    { scope: key.scope, ip: key.ip },
    AUTH_IP_RATE_LIMIT,
    now,
  );
  if (aggregate.limited) {
    throw new ApiError(
      "RATE_LIMITED",
      "Too many attempts. Try again later.",
      429,
      aggregate.retryAfterSeconds,
    );
  }
}
