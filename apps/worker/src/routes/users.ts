import {
  createUserSchema,
  DEFAULT_LOCALE,
  deleteMemberSchema,
  type CreateUserResponse,
  type UsersResponse,
} from "@ponica/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { insertDefaultSettings } from "../db/config.js";
import { getDb } from "../db/context.js";
import { toUser } from "../db/mappers.js";
import {
  deleteAccountScopedRows,
  loadHouseholdUsers,
  loadUserRow,
} from "../db/queries.js";
import { auditEvents, users } from "../db/schema.js";
import type { AppEnv } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { auditEvent } from "../lib/audit.js";
import { clientIp, nowOf, readBody, requireUser } from "../lib/http.js";
import { assertCanManageUsers, isRemovableHouseholdMember, sortHouseholdUsers } from "../services/household.js";
import {
  generateInviteToken,
  hashInviteToken,
  inviteExpiry,
} from "../services/sessions.js";

/**
 * Owner-only household member management (api-contract "Users"). A provisioned member
 * has no password (`password_hash = ""`) until they claim the account via
 * `POST /api/auth/set-password`. Only the owner account is returned/created/removed here;
 * non-owners get `403 FORBIDDEN`.
 */
export const userRoutes = new Hono<AppEnv>();

userRoutes.get("/", async (c) => {
  const user = requireUser(c);
  assertCanManageUsers(user.isOwner);
  const db = getDb(c.env.DB);
  const rows = await loadHouseholdUsers(db, user.id);
  const body: UsersResponse = { users: sortHouseholdUsers(rows).map(toUser) };
  return c.json(body);
});

userRoutes.post("/", async (c) => {
  const now = nowOf(c);
  const user = requireUser(c);
  assertCanManageUsers(user.isOwner);
  const input = await readBody(c, createUserSchema);
  const db = getDb(c.env.DB);

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);
  if (existing.length > 0) {
    throw new ApiError("EMAIL_TAKEN", "That email is already registered.", 409);
  }

  const id = crypto.randomUUID();
  const name = input.name && input.name.length > 0 ? input.name : null;
  // Single-use invitation proof: the owner receives the raw token once; only its hash is
  // stored, with a bounded lifetime, so an e-mail address alone cannot claim the account.
  const inviteToken = generateInviteToken();
  const inviteExpiresAt = inviteExpiry(now);
  try {
    await db.insert(users).values({
      id,
      email: input.email,
      name,
      // Empty-string sentinel: the member sets their password on first login.
      passwordHash: "",
      isOwner: false,
      householdId: user.id,
      inviteTokenHash: await hashInviteToken(inviteToken),
      inviteExpiresAt,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (String((error as Error).message).toLowerCase().includes("unique")) {
      throw new ApiError("EMAIL_TAKEN", "That email is already registered.", 409);
    }
    throw error;
  }
  await insertDefaultSettings(db, id, DEFAULT_LOCALE, now);

  const row = await loadUserRow(db, id);
  if (!row) throw new ApiError("INTERNAL", "Member could not be created.", 500);
  await auditEvent(
    db,
    { event: "invite.created", userId: user.id, detail: `member:${id}`, ip: clientIp(c) },
    now,
  );
  // The token is returned exactly once, in the owner's authenticated response. It is
  // never stored client-side or returned by GET /api/users.
  const body: CreateUserResponse = {
    user: toUser(row),
    inviteToken,
    inviteExpiresAt,
  };
  return c.json(body);
});

userRoutes.delete("/:id", async (c) => {
  const now = nowOf(c);
  const user = requireUser(c);
  assertCanManageUsers(user.isOwner);
  // Server-side confirmation for a destructive owner action (the UI also confirms).
  const db = getDb(c.env.DB);
  await readBody(c, deleteMemberSchema);
  const targetId = c.req.param("id");
  const target = await loadUserRow(db, targetId);
  if (!target || !isRemovableHouseholdMember(target, user.id)) {
    throw new ApiError("NOT_FOUND", "Household member not found.", 404);
  }
  // Membership rows only: the household garden data belongs to the owner account.
  await deleteAccountScopedRows(db, targetId);
  // Account-scoped audit rows follow the account on removal.
  await db.delete(auditEvents).where(eq(auditEvents.userId, targetId));
  await auditEvent(
    db,
    { event: "member.removed", userId: user.id, detail: `member:${targetId}`, ip: clientIp(c) },
    now,
  );
  return c.body(null, 204);
});
