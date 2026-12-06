import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { getDb } from "./db/context.js";
import { toUser } from "./db/mappers.js";
import { sessions, users } from "./db/schema.js";
import type { AppEnv } from "./env.js";
import { ApiError } from "./lib/api-error.js";
import { SESSION_COOKIE, hashSessionToken } from "./services/sessions.js";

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
  c.set("tokenHash", null);
  await next();
};

export const securityGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  const method = c.req.method;
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const origin = c.req.header("origin");
    if (origin) {
      let crossOrigin = true;
      try {
        crossOrigin = new URL(origin).origin !== new URL(c.req.url).origin;
      } catch {
        crossOrigin = true;
      }
      if (crossOrigin) {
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
  const token = getCookie(c, SESSION_COOKIE);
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
        c.set("user", toUser(row.user));
      } else {
        await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
      }
    }
  }
  await next();
};
