import {
  DEFAULT_LOCALE,
  signInSchema,
  signUpSchema,
  type AuthResponse,
  type SessionResponse,
} from "@ponica/shared";
import { and, eq, lt } from "drizzle-orm";
import { Hono } from "hono";
import { countUsers, getSignupsOpen, loadUserSettings, setSignupsOpen } from "../db/config.js";
import { getDb } from "../db/context.js";
import { toUser } from "../db/mappers.js";
import { sessions, userSettings, users } from "../db/schema.js";
import type { AppEnv } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import {
  clearSessionCookie,
  clientIp,
  nowOf,
  readBody,
  setSessionCookie,
} from "../lib/http.js";
import {
  hashPassword,
  resolvePasswordIterations,
  verifyPassword,
  verifyPasswordAgainstDummy,
} from "../services/password.js";
import {
  LOGIN_RATE_LIMIT,
  SIGNUP_RATE_LIMIT,
  hitRateLimit,
  type KvLike,
  type RateLimitWindow,
} from "../services/rate-limit.js";
import {
  generateSessionToken,
  hashSessionToken,
  sessionExpiry,
} from "../services/sessions.js";

/**
 * Session auth implemented in the Worker (implementation-notes D1) instead of Better
 * Auth: email+password, PBKDF2-SHA256 hashes, D1 session rows (token hashes only),
 * HttpOnly cookie, first-user-owner lock, KV rate limits.
 */
export const authRoutes = new Hono<AppEnv>();

async function enforceRateLimit(
  kv: KvLike,
  key: Parameters<typeof hitRateLimit>[1],
  window: RateLimitWindow,
  now: number,
): Promise<void> {
  const result = await hitRateLimit(kv, key, window, now);
  if (result.limited) {
    throw new ApiError(
      "RATE_LIMITED",
      "Too many attempts. Try again later.",
      429,
      result.retryAfterSeconds,
    );
  }
}

async function buildAuthResponse(db: ReturnType<typeof getDb>, userId: string): Promise<AuthResponse> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const row = rows[0];
  if (!row) throw new ApiError("AUTH_REQUIRED", "Session is no longer valid.", 401);
  const settings = await loadUserSettings(db, userId);
  return { user: toUser(row), settings };
}

authRoutes.get("/session", async (c) => {
  const db = getDb(c.env.DB);
  const user = c.get("user");
  const hasUsers = (await countUsers(db)) > 0;
  if (!user) {
    const body: SessionResponse = {
      authenticated: false,
      user: null,
      settings: null,
      hasUsers,
    };
    return c.json(body);
  }
  const settings = await loadUserSettings(db, user.id);
  const body: SessionResponse = { authenticated: true, user, settings, hasUsers };
  return c.json(body);
});

authRoutes.post("/sign-up", async (c) => {
  const now = nowOf(c);
  const input = await readBody(c, signUpSchema);
  const db = getDb(c.env.DB);

  await enforceRateLimit(c.env.KV, { scope: "signup", ip: clientIp(c) }, SIGNUP_RATE_LIMIT, now);

  const userCount = await countUsers(db);
  if (userCount > 0 && !(await getSignupsOpen(db))) {
    throw new ApiError("SIGNUPS_LOCKED", "Sign-ups are closed on this instance.", 403);
  }
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1);
  if (existing.length > 0) {
    throw new ApiError("EMAIL_TAKEN", "That email is already registered.", 409);
  }

  const iterations = resolvePasswordIterations(c.env.PASSWORD_ITERATIONS);
  const passwordHash = await hashPassword(input.password, iterations);
  const userId = crypto.randomUUID();
  const isOwner = userCount === 0;
  const locale = input.locale ?? DEFAULT_LOCALE;
  const name = input.name && input.name.length > 0 ? input.name : null;

  try {
    await db.batch([
      db.insert(users).values({
        id: userId,
        email: input.email,
        name,
        passwordHash,
        isOwner,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(userSettings).values({
        userId,
        language: locale,
        theme: "system",
        pushGerminate: true,
        pushAb: true,
        pushHarvest: true,
        updatedAt: now,
      }),
    ]);
  } catch (error) {
    if (String((error as Error).message).toLowerCase().includes("unique")) {
      throw new ApiError("EMAIL_TAKEN", "That email is already registered.", 409);
    }
    throw error;
  }
  // The owner's first sign-up closes public sign-ups (api-contract / implementation-notes D10).
  if (isOwner) await setSignupsOpen(db, false, now);

  const token = generateSessionToken();
  await db.insert(sessions).values({
    tokenHash: await hashSessionToken(token),
    userId,
    createdAt: now,
    expiresAt: sessionExpiry(now),
  });
  setSessionCookie(c, token);
  return c.json(await buildAuthResponse(db, userId));
});

authRoutes.post("/sign-in", async (c) => {
  const now = nowOf(c);
  const input = await readBody(c, signInSchema);
  const db = getDb(c.env.DB);

  await enforceRateLimit(
    c.env.KV,
    {
      scope: "signin",
      ip: clientIp(c),
      subject: await hashSessionToken(input.email),
    },
    LOGIN_RATE_LIMIT,
    now,
  );

  const rows = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  const row = rows[0];
  const iterations = resolvePasswordIterations(c.env.PASSWORD_ITERATIONS);
  const valid = row
    ? await verifyPassword(input.password, row.passwordHash)
    : await verifyPasswordAgainstDummy(input.password, iterations);
  if (!row || !valid) {
    throw new ApiError("INVALID_CREDENTIALS", "Email or password is incorrect.", 401);
  }

  // Rotate: a new 32-byte token per sign-in; only expired rows are pruned so the
  // account can stay signed in on other devices.
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, row.id), lt(sessions.expiresAt, now)));
  const token = generateSessionToken();
  await db.insert(sessions).values({
    tokenHash: await hashSessionToken(token),
    userId: row.id,
    createdAt: now,
    expiresAt: sessionExpiry(now),
  });
  setSessionCookie(c, token);
  return c.json(await buildAuthResponse(db, row.id));
});

authRoutes.post("/sign-out", async (c) => {
  const db = getDb(c.env.DB);
  const tokenHash = c.get("tokenHash");
  if (tokenHash) await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  clearSessionCookie(c);
  return c.body(null, 204);
});
