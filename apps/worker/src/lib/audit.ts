import type { Db } from "../db/context.js";
import { auditEvents } from "../db/schema.js";

/**
 * Security audit trail: auth, membership and destructive account events. Writes are
 * best-effort — an audit failure must never turn a successful auth or deletion into a
 * 500 for the caller — but they are logged so the operator sees the gap.
 *
 * No passwords, tokens, session ids or e-mail bodies are recorded, only the account id,
 * a stable event name, an optional source IP and a short non-secret detail.
 */
export interface AuditEventInput {
  event:
    | "owner.signup"
    | "auth.signin.success"
    | "auth.signin.failure"
    | "auth.signout"
    | "invite.claimed"
    | "invite.created"
    | "member.removed"
    | "account.deleted"
    | "push.subscribed"
    | "push.unsubscribed";
  userId?: string | null;
  detail?: string | null;
  ip?: string | null;
}

export async function auditEvent(db: Db, input: AuditEventInput, now: number): Promise<void> {
  try {
    await db.insert(auditEvents).values({
      id: crypto.randomUUID(),
      userId: input.userId ?? null,
      event: input.event,
      detail: input.detail ?? null,
      ip: input.ip ?? null,
      createdAt: now,
    });
  } catch (error) {
    console.error("audit event write failed:", input.event, error);
  }
}
