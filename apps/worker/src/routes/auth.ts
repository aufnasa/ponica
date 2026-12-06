import {
  DEFAULT_LOCALE,
  identifySchema,
  setPasswordSchema,
  signInSchema,
  signUpSchema,
  type AuthResponse,
  type IdentifyResponse,
  type SessionResponse,
} from "@ponica/shared";
import { and, eq, lt } from "drizzle-orm";
import { Hono } from "hono";
import { countUsers, insertDefaultSettings, loadUserSettings } from "../db/config.js";
import { getDb } from "../db/context.js";
import { toUser } from "../db/mappers.js";
import { sessions, users } from "../db/schema.js";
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
  canRegisterOwner,
  identifyOutcomeFor,
  isInvitedAccount,
  setPasswordOutcomeFor,
} from "../services/household.js";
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
 * Invite-only account model (owner decision, no public registration):
 * - first run (0 accounts): `sign-up` creates the owner;
 * - afterwards sign-up is always 403; the owner provisions members via `POST /api/users`;
 * - `identify` tells the login screen whether a provisioned account still needs a password;
 * - `set-password` claims an invited account once and signs it in;
 * - `sign-in` rejects invited accounts (no password set yet) like any bad credential.
 *
 * PBKDF2-SHA256 hashes, D1 session rows (token hashes only), HttpOnly cookie and KV rate
 * limits are unchanged from the previous auth implementation.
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

/** Start a fresh 32-byte session token, persist its hash, and set the cookie. */
async function startSession(
  c: Parameters<typeof setSessionCookie>[0],
  db: ReturnType<typeof getDb>,
  userId: string,
  now: number,
): Promise<string> {
  const token = generateSessionToken();
  await db.insert(sessions).values({
    tokenHash: await hashSessionToken(token),
    userId,
    createdAt: now,
    expiresAt: sessionExpiry(now),
  });
  setSessionCookie(c, token);
  return token;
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

/**
 * Login step 1. Never registers: an unknown email is a 404 so the login screen can tell
 * the user to ask the owner for an invite.
 */
authRoutes.post("/identify", async (c) => {
  const now = nowOf(c);
  const input = await readBody(c, identifySchema);
  const db = getDb(c.env.DB);

  await enforceRateLimit(
    c.env.KV,
    { scope: "identify", ip: clientIp(c), subject: await hashSessionToken(input.email) },
    LOGIN_RATE_LIMIT,
    now,
  );

  const rows = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  const outcome = identifyOutcomeFor(rows[0] ?? null);
  if (outcome.kind === "not_found") {
    throw new ApiError("NOT_FOUND", "No account with that email on this instance.", 404);
  }
  const body: IdentifyResponse = { status: outcome.status, name: outcome.name };
  return c.json(body);
});

/** First login for an owner-provisioned account: choose a password, then sign in. */
authRoutes.post("/set-password", async (c) => {
  const now = nowOf(c);
  const input = await readBody(c, setPasswordSchema);
  const db = getDb(c.env.DB);

  await enforceRateLimit(
    c.env.KV,
    { scope: "set-password", ip: clientIp(c), subject: await hashSessionToken(input.email) },
    LOGIN_RATE_LIMIT,
    now,
  );

  const rows = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  const row = rows[0];
  const outcome = setPasswordOutcomeFor(row ?? null);
  if (outcome === "not_found" || !row) {
    throw new ApiError("NOT_FOUND", "No account with that email on this instance.", 404);
  }
  if (outcome === "already_set") {
    throw new ApiError("INVALID_INPUT", "A password is already set for this account.", 409);
  }

  const iterations = resolvePasswordIterations(c.env.PASSWORD_ITERATIONS);
  const passwordHash = await hashPassword(input.password, iterations);
  await db
    .update(users)
    .set({ passwordHash, updatedAt: now })
    .where(eq(users.id, row.id));

  await startSession(c, db, row.id, now);
  return c.json(await buildAuthResponse(db, row.id));
});

/**
 * First run only: creates the owner account and its household. Once any account exists
 * this is `403 SIGNUPS_LOCKED` — there is no public registration.
 */
authRoutes.post("/sign-up", async (c) => {
  const now = nowOf(c);
  const input = await readBody(c, signUpSchema);
  const db = getDb(c.env.DB);

  await enforceRateLimit(c.env.KV, { scope: "signup", ip: clientIp(c) }, SIGNUP_RATE_LIMIT, now);

  const userCount = await countUsers(db);
  if (!canRegisterOwner(userCount)) {
    throw new ApiError(
      "SIGNUPS_LOCKED",
      "This instance already has an owner. Ask the owner to add you as a household member.",
      403,
    );
  }
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1);
  if (existing.length > 0) {
    throw new ApiError("EMAIL_TAKEN", "That email is already registered.", 409);
  }

  const iterations = resolvePasswordIterations(c.env.PASSWORD_ITERATIONS);
  const passwordHash = await hashPassword(input.password, iterations);
  const userId = crypto.randomUUID();
  const locale = input.locale ?? DEFAULT_LOCALE;
  const name = input.name && input.name.length > 0 ? input.name : null;

  try {
    await db.insert(users).values({
      id: userId,
      email: input.email,
      name,
      passwordHash,
      isOwner: true,
      householdId: userId,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (String((error as Error).message).toLowerCase().includes("unique")) {
      throw new ApiError("EMAIL_TAKEN", "That email is already registered.", 409);
    }
    throw error;
  }
  await insertDefaultSettings(db, userId, locale, now);
  await startSession(c, db, userId, now);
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
  // Invited accounts have no password yet: treat exactly like a wrong password.
  const valid =
    row && !isInvitedAccount(row.passwordHash)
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
  await startSession(c, db, row.id, now);
  return c.json(await buildAuthResponse(db, row.id));
});

authRoutes.post("/sign-out", async (c) => {
  const db = getDb(c.env.DB);
  const tokenHash = c.get("tokenHash");
  if (tokenHash) await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  clearSessionCookie(c);
  return c.body(null, 204);
});
