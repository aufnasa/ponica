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
import { auditEvent } from "../lib/audit.js";
import {
  clearSessionCookie,
  clientIp,
  nowOf,
  readBody,
  setSessionCookie,
} from "../lib/http.js";
import { identifyOutcomeFor, isInvitedAccount } from "../services/household.js";
import {
  hashPassword,
  resolvePasswordIterations,
  verifyPassword,
  verifyPasswordAgainstDummy,
} from "../services/password.js";
import { enforceAuthRateLimit, enforceRateLimit, SIGNUP_RATE_LIMIT } from "../services/rate-limit.js";
import {
  generateSessionToken,
  hashInviteToken,
  hashSessionToken,
  sessionExpiry,
} from "../services/sessions.js";

/**
 * Invite-only account model (owner decision, no public registration):
 * - first run (0 accounts): `sign-up` creates the owner with one conditional INSERT so
 *   concurrent first requests cannot create two owners;
 * - afterwards sign-up is always 403; the owner provisions members via `POST /api/users`,
 *   which returns a single-use invite token exactly once;
 * - `identify` tells the login screen whether a provisioned account still needs a password
 *   (status only — no display name);
 * - `set-password` requires the invite token and claims the account with one conditional
 *   UPDATE, so a claim is one-time even under concurrency;
 * - `sign-in` rejects invited accounts (no password set yet) like any bad credential.
 */
export const authRoutes = new Hono<AppEnv>();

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
 * the user to ask the owner for an invite. Deliberately status-only (no display name).
 */
authRoutes.post("/identify", async (c) => {
  const now = nowOf(c);
  const input = await readBody(c, identifySchema);
  const db = getDb(c.env.DB);

  await enforceAuthRateLimit(
    c.env.DB,
    {
      scope: "identify",
      ip: clientIp(c),
      subject: await hashSessionToken(input.email),
    },
    now,
  );

  const rows = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  const outcome = identifyOutcomeFor(rows[0] ?? null);
  if (outcome.kind === "not_found") {
    throw new ApiError("NOT_FOUND", "No account with that email on this instance.", 404);
  }
  const body: IdentifyResponse = { status: outcome.status };
  return c.json(body);
});

/**
 * First login for an owner-provisioned account. The single-use invite token is the proof
 * of invitation possession; the UPDATE is conditional on the empty-password sentinel and
 * the same token hash, so only one concurrent claim can win and a consumed token cannot
 * be replayed. Invalid, expired and unknown claims share one generic 404.
 */
authRoutes.post("/set-password", async (c) => {
  const now = nowOf(c);
  const input = await readBody(c, setPasswordSchema);
  const db = getDb(c.env.DB);

  await enforceAuthRateLimit(
    c.env.DB,
    {
      scope: "set-password",
      ip: clientIp(c),
      subject: await hashSessionToken(input.email),
    },
    now,
  );

  const rows = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  const row = rows[0];
  if (!row || !isInvitedAccount(row.passwordHash)) {
    throw new ApiError("NOT_FOUND", "No claimable invitation for that email.", 404);
  }
  const tokenHash = await hashInviteToken(input.inviteToken);
  const invitationUsable =
    row.inviteTokenHash !== null &&
    row.inviteExpiresAt !== null &&
    row.inviteExpiresAt > now &&
    row.inviteTokenHash === tokenHash;
  if (!invitationUsable) {
    throw new ApiError("NOT_FOUND", "No claimable invitation for that email.", 404);
  }

  const iterations = resolvePasswordIterations(c.env.PASSWORD_ITERATIONS);
  const passwordHash = await hashPassword(input.password, iterations);
  const updated = await db
    .update(users)
    .set({ passwordHash, inviteTokenHash: null, inviteExpiresAt: null, updatedAt: now })
    .where(
      and(
        eq(users.id, row.id),
        eq(users.passwordHash, ""),
        eq(users.inviteTokenHash, tokenHash),
      ),
    )
    .run();
  if ((updated.meta?.changes ?? 0) !== 1) {
    throw new ApiError(
      "INVALID_INPUT",
      "This invitation has already been claimed. Ask the owner for a new invite.",
      409,
    );
  }

  await auditEvent(db, { event: "invite.claimed", userId: row.id, ip: clientIp(c) }, now);
  await startSession(c, db, row.id, now);
  return c.json(await buildAuthResponse(db, row.id));
});

/**
 * First run only: creates the owner account and its household. The INSERT itself checks
 * that the users table is still empty, so two concurrent first requests cannot both win;
 * once any account exists this is `403 SIGNUPS_LOCKED`.
 */
authRoutes.post("/sign-up", async (c) => {
  const now = nowOf(c);
  const input = await readBody(c, signUpSchema);
  const db = getDb(c.env.DB);

  await enforceRateLimit(c.env.DB, { scope: "signup", ip: clientIp(c) }, SIGNUP_RATE_LIMIT, now);

  const iterations = resolvePasswordIterations(c.env.PASSWORD_ITERATIONS);
  const passwordHash = await hashPassword(input.password, iterations);
  const userId = crypto.randomUUID();
  const locale = input.locale ?? DEFAULT_LOCALE;
  const name = input.name && input.name.length > 0 ? input.name : null;

  try {
    const inserted = await c.env.DB.prepare(
      `INSERT INTO users (id, email, name, password_hash, is_owner, household_id, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, 1, ?1, ?5, ?5
       WHERE NOT EXISTS (SELECT 1 FROM users)`,
    )
      .bind(userId, input.email, name, passwordHash, now)
      .run();
    if ((inserted.meta?.changes ?? 0) !== 1) {
      throw new ApiError(
        "SIGNUPS_LOCKED",
        "This instance already has an owner. Ask the owner to add you as a household member.",
        403,
      );
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (String((error as Error).message).toLowerCase().includes("unique")) {
      throw new ApiError("EMAIL_TAKEN", "That email is already registered.", 409);
    }
    throw error;
  }

  await insertDefaultSettings(db, userId, locale, now);
  await auditEvent(db, { event: "owner.signup", userId, ip: clientIp(c) }, now);
  await startSession(c, db, userId, now);
  return c.json(await buildAuthResponse(db, userId));
});

authRoutes.post("/sign-in", async (c) => {
  const now = nowOf(c);
  const input = await readBody(c, signInSchema);
  const db = getDb(c.env.DB);

  await enforceAuthRateLimit(
    c.env.DB,
    {
      scope: "signin",
      ip: clientIp(c),
      subject: await hashSessionToken(input.email),
    },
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
    await auditEvent(
      db,
      { event: "auth.signin.failure", userId: row?.id ?? null, ip: clientIp(c) },
      now,
    );
    throw new ApiError("INVALID_CREDENTIALS", "Email or password is incorrect.", 401);
  }

  // Rotate: a new 32-byte token per sign-in; only expired rows are pruned so the
  // account can stay signed in on other devices.
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, row.id), lt(sessions.expiresAt, now)));
  await startSession(c, db, row.id, now);
  await auditEvent(db, { event: "auth.signin.success", userId: row.id, ip: clientIp(c) }, now);
  return c.json(await buildAuthResponse(db, row.id));
});

authRoutes.post("/sign-out", async (c) => {
  const db = getDb(c.env.DB);
  const tokenHash = c.get("tokenHash");
  const user = c.get("user");
  if (tokenHash) await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  if (user) {
    await auditEvent(
      db,
      { event: "auth.signout", userId: user.id, ip: clientIp(c) },
      nowOf(c),
    );
  }
  clearSessionCookie(c);
  return c.body(null, 204);
});
