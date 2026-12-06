/** Cryptographically random ids, available in browsers, Workers, and Node 22. */
export function newId(): string {
  return crypto.randomUUID();
}

/**
 * Client-generated id for offline-safe log inserts. Replaying the same queued mutation
 * with the same id makes the write idempotent on the server.
 */
export function newClientId(): string {
  return crypto.randomUUID();
}
