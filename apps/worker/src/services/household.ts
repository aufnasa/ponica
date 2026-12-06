import type { User } from "@ponica/shared";
import { ApiError } from "../lib/api-error.js";

/**
 * Household account rules (no public registration, first-run owner, owner-provisioned
 * members). Kept as pure functions so the auth path and user-management rules are
 * unit-testable without a D1 mock; routes apply them around their queries.
 */

/** `invited` when the owner created the account but no password has been chosen yet. */
export function userStatusForPasswordHash(passwordHash: string): User["status"] {
  return passwordHash === "" ? "invited" : "active";
}

export function isInvitedAccount(passwordHash: string): boolean {
  return passwordHash === "";
}

/** Login step 1 answer for a known, provisioned account. */
export function identifyStatusForPasswordHash(
  passwordHash: string,
): "password_required" | "setup_required" {
  return passwordHash === "" ? "setup_required" : "password_required";
}

export type IdentifyOutcome =
  | { kind: "not_found" }
  | { kind: "found"; status: "password_required" | "setup_required"; name: string | null };

/**
 * `POST /api/auth/identify` decision table. Unknown emails are 404 — there is no
 * registration path — and known accounts report whether a password still needs to be
 * chosen.
 */
export function identifyOutcomeFor(
  user: { passwordHash: string; name: string | null } | null,
): IdentifyOutcome {
  if (!user) return { kind: "not_found" };
  return {
    kind: "found",
    status: identifyStatusForPasswordHash(user.passwordHash),
    name: user.name,
  };
}

export type SetPasswordOutcome = "not_found" | "already_set" | "claimable";

/** `POST /api/auth/set-password` decision table (unknown / already claimed / claimable). */
export function setPasswordOutcomeFor(user: { passwordHash: string } | null): SetPasswordOutcome {
  if (!user) return "not_found";
  return canSetPassword(user.passwordHash) ? "claimable" : "already_set";
}

/** Sign-up is only the first-run owner path: any existing account locks it. */
export function canRegisterOwner(userCount: number): boolean {
  return userCount === 0;
}

/** Owner sets the password once; an invited account is the only account without one. */
export function canSetPassword(passwordHash: string): boolean {
  return passwordHash === "";
}

export interface HouseholdUserRef {
  id: string;
  isOwner: boolean;
  createdAt: number;
}

/**
 * Owner + household members, owner first, then by creation order (api-contract
 * "Users"). Stable and independent of the DB's collapse ordering.
 */
export function sortHouseholdUsers<T extends HouseholdUserRef>(rows: T[]): T[] {
  return [...rows].sort((left, right) => {
    if (left.isOwner !== right.isOwner) return left.isOwner ? -1 : 1;
    if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt;
    return left.id.localeCompare(right.id);
  });
}

/** `dataUserId` scoping: the owner's own id, otherwise the owner id the member belongs to. */
export function dataUserIdFor(user: {
  id: string;
  isOwner: boolean;
  householdId: string | null;
}): string {
  if (user.isOwner) return user.id;
  return user.householdId ?? user.id;
}

export function assertCanManageUsers(isOwner: boolean): void {
  if (!isOwner) {
    throw new ApiError("FORBIDDEN", "Only the instance owner can manage household members.", 403);
  }
}

/**
 * A removable household member is a non-owner row whose household points at this owner.
 * (The owner can never remove themselves through member management.)
 */
export function isRemovableHouseholdMember(
  target: { id: string; isOwner: boolean; householdId: string | null },
  ownerId: string,
): boolean {
  return target.id !== ownerId && !target.isOwner && target.householdId === ownerId;
}

export type AccountDeletionPlan = "cascade-household" | "remove-membership";

/**
 * `DELETE /api/account` semantics:
 * - member: removes their own membership only, household data stays;
 * - owner with members: 409, members must be removed first;
 * - sole owner: deletes the whole household data tree.
 */
export function accountDeletionPlan(isOwner: boolean, memberCount: number): AccountDeletionPlan {
  if (!isOwner) return "remove-membership";
  if (memberCount > 0) {
    throw new ApiError(
      "INVALID_INPUT",
      "Remove household members before deleting the owner account.",
      409,
    );
  }
  return "cascade-household";
}
