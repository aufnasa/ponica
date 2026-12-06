import { describe, expect, it } from "vitest";
import { ApiError } from "../lib/api-error.js";
import {
  accountDeletionPlan,
  assertCanManageUsers,
  canRegisterOwner,
  canSetPassword,
  dataUserIdFor,
  identifyOutcomeFor,
  identifyStatusForPasswordHash,
  isInvitedAccount,
  isRemovableHouseholdMember,
  setPasswordOutcomeFor,
  sortHouseholdUsers,
  userStatusForPasswordHash,
} from "./household.js";

const ACTIVE_HASH = "pbkdf2-sha256$60000$c2FsdA$aGFzaA";
const INVITED_HASH = "";

describe("invite-only account rules", () => {
  it("derives the User.status exposed by the API", () => {
    expect(userStatusForPasswordHash(ACTIVE_HASH)).toBe("active");
    expect(userStatusForPasswordHash(INVITED_HASH)).toBe("invited");
    expect(isInvitedAccount(INVITED_HASH)).toBe(true);
    expect(isInvitedAccount(ACTIVE_HASH)).toBe(false);
  });

  it("answered login step 1 with setup_required for invited accounts", () => {
    expect(identifyStatusForPasswordHash(INVITED_HASH)).toBe("setup_required");
    expect(identifyStatusForPasswordHash(ACTIVE_HASH)).toBe("password_required");
  });

  it("classifies identify for unknown / invited / claimed accounts (path rules)", () => {
    expect(identifyOutcomeFor(null)).toEqual({ kind: "not_found" });
    expect(identifyOutcomeFor({ passwordHash: INVITED_HASH, name: "Aisyah" })).toEqual({
      kind: "found",
      status: "setup_required",
      name: "Aisyah",
    });
    expect(identifyOutcomeFor({ passwordHash: ACTIVE_HASH, name: null })).toEqual({
      kind: "found",
      status: "password_required",
      name: null,
    });
  });

  it("classifies set-password for unknown / already-claimed / claimable accounts", () => {
    expect(setPasswordOutcomeFor(null)).toBe("not_found");
    expect(setPasswordOutcomeFor({ passwordHash: ACTIVE_HASH })).toBe("already_set");
    expect(setPasswordOutcomeFor({ passwordHash: INVITED_HASH })).toBe("claimable");
  });

  it("only allows the first-run owner sign-up", () => {
    expect(canRegisterOwner(0)).toBe(true);
    expect(canRegisterOwner(1)).toBe(false);
    expect(canRegisterOwner(5)).toBe(false);
  });

  it("lets an invited account claim a password exactly once", () => {
    expect(canSetPassword(INVITED_HASH)).toBe(true);
    expect(canSetPassword(ACTIVE_HASH)).toBe(false);
  });

  it("resolves the shared household data owner (dataUserId)", () => {
    expect(dataUserIdFor({ id: "owner-1", isOwner: true, householdId: "owner-1" })).toBe("owner-1");
    // Defensive: an owner row whose household column is null still owns its own data.
    expect(dataUserIdFor({ id: "owner-1", isOwner: true, householdId: null })).toBe("owner-1");
    expect(dataUserIdFor({ id: "member-1", isOwner: false, householdId: "owner-1" })).toBe("owner-1");
    expect(dataUserIdFor({ id: "member-1", isOwner: false, householdId: null })).toBe("member-1");
  });
});

describe("owner-only user management rules", () => {
  it("lists the owner first, then members by creation time", () => {
    const sorted = sortHouseholdUsers([
      { id: "m2", isOwner: false, createdAt: 20 },
      { id: "owner", isOwner: true, createdAt: 30 },
      { id: "m1", isOwner: false, createdAt: 10 },
    ]);
    expect(sorted.map((row) => row.id)).toEqual(["owner", "m1", "m2"]);
  });

  it("rejects non-owner management with 403 FORBIDDEN", () => {
    expect(() => assertCanManageUsers(true)).not.toThrow();
    expect(() => assertCanManageUsers(false)).toThrowError(ApiError);
    try {
      assertCanManageUsers(false);
    } catch (error) {
      expect(error).toMatchObject({ code: "FORBIDDEN", status: 403 });
    }
  });

  it("only removes non-owner members of the caller's household", () => {
    const ownerId = "owner-1";
    expect(
      isRemovableHouseholdMember({ id: "member-1", isOwner: false, householdId: ownerId }, ownerId),
    ).toBe(true);
    // The owner cannot remove themselves through member management.
    expect(
      isRemovableHouseholdMember({ id: ownerId, isOwner: true, householdId: ownerId }, ownerId),
    ).toBe(false);
    // Members of another household are never visible/removable.
    expect(
      isRemovableHouseholdMember({ id: "x", isOwner: false, householdId: "owner-2" }, ownerId),
    ).toBe(false);
    // An unaffiliated account is not a member.
    expect(
      isRemovableHouseholdMember({ id: "x", isOwner: false, householdId: null }, ownerId),
    ).toBe(false);
  });
});

describe("account deletion rules", () => {
  it("removes only the membership for a member", () => {
    expect(accountDeletionPlan(false, 0)).toBe("remove-membership");
    // The member count is irrelevant for a member account.
    expect(accountDeletionPlan(false, 3)).toBe("remove-membership");
  });

  it("cascades only for a sole owner", () => {
    expect(accountDeletionPlan(true, 0)).toBe("cascade-household");
    expect(() => accountDeletionPlan(true, 1)).toThrowError(ApiError);
    try {
      accountDeletionPlan(true, 2);
    } catch (error) {
      expect(error).toMatchObject({ code: "INVALID_INPUT", status: 409 });
    }
  });
});
