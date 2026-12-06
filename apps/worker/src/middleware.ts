import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { getDb } from "./db/context.js";
import { toUser } from "./db/mappers.js";
import { sessions, users } from "./db/schema.js";
import type { AppEnv } from "./env.js";
import { ApiError } from "./lib/api-error.js";
import { dataUserIdFor } from "./services/household.js";
import { SESSION_COOKIE, SESSION_COOKIE_HOST, hashSessionToken } from "./services/sessions.js";

/**
 * Request middleware chain for `/api/*`:
 * 1. `attachNow` — one clock reading per request.
 * 2. `securityGuard` — same-origin check on mutations + reject `text/plain` bodies
 *    (api-contract "CORS / CSRF").
 * 3. `attachSession` — resolve the HttpOnly session cookie to a user, or null.
 */

export const attachNow: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set("now", Date.now());
  c.set("user", null);
  c.set("dataUserId", "");
  c.set("tokenHash", null);
  await next();
};

/**
 * The local Vite dev server proxies `/api` from `localhost:5173` to `127.0.0.1:8787`, so the
 * browser's Origin header never matches the Worker URL by origin. Both are loopback hosts in
 * that setup; treat loopback↔loopback as same-origin. Production hosts are unaffected: a
 * non-loopback Origin is still rejected when it does not match the request origin.
 */
function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "127.0.0.1" ||
    normalized === "[::1]" ||
    normalized === "::1"
  );
}

function isSameOrigin(origin: string, requestUrl: string): boolean {
  try {
    const from = new URL(origin);
    const to = new URL(requestUrl);
    if (from.origin === to.origin) return true;
    return isLoopbackHostname(from.hostname) && isLoopbackHostname(to.hostname);
  } catch {
    return false;
  }
}

export const securityGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  const method = c.req.method;
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const origin = c.req.header("origin");
    if (origin) {
      if (!isSameOrigin(origin, c.req.url)) {
        throw new ApiError("FORBIDDEN", "Cross-origin request rejected.", 403);
      }
    }
    const contentType = (c.req.header("content-type") ?? "").toLowerCase();
    if (contentType.startsWith("text/plain")) {
      throw new ApiError("FORBIDDEN", "text/plain requests are not allowed.", 403);
    }
  }
  await next();
};

export const attachSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  // HTTPS uses the __Host- prefix, plain-HTTP local development the unprefixed name.
  const token = getCookie(c, SESSION_COOKIE_HOST) ?? getCookie(c, SESSION_COOKIE);
  if (token) {
    const tokenHash = await hashSessionToken(token);
    c.set("tokenHash", tokenHash);
    const db = getDb(c.env.DB);
    const rows = await db
      .select({ user: users, expiresAt: sessions.expiresAt })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);
    const row = rows[0];
    if (row) {
      if (row.expiresAt > c.get("now")) {
        const user = toUser(row.user);
        c.set("user", user);
        // Shared household garden data is scoped to the owner account id.
        c.set("dataUserId", dataUserIdFor({
          id: row.user.id,
          isOwner: row.user.isOwner,
          householdId: row.user.householdId,
        }));
      } else {
        await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
      }
    }
  }
  await next();
};
