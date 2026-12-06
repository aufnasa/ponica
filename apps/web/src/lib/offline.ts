import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  AbTopUpInput,
  AdvanceStageInput,
  CreateBatchInput,
  NoteInput,
} from "@ponica/shared";
import { api, isNetworkError } from "./api";

/**
 * Offline queue for log writes. A log must never be blocked behind the network:
 * mutations that can be replayed idempotently (the server keys log rows by `clientId`)
 * are stored in IndexedDB and replayed in creation order when the browser reconnects.
 *
 * Every record is bound to the account that enqueued it (`accountId`). Sign-out and
 * account deletion purge the queue (and the account-scoped CacheStorage snapshots);
 * a flush only ever replays records that belong to the currently signed-in account, so
 * a removed member's writes can never be replayed under the next account.
 */

export type OfflineOperation = {
  id: string;
  /** Account that enqueued the write. Never replayed for any other account. */
  accountId: string;
  createdAt: number;
} & (
  | { kind: "advanceStage"; batchId: string; input: AdvanceStageInput }
  | { kind: "abTopUp"; batchId: string; input: AbTopUpInput }
  | { kind: "addNote"; batchId: string; input: NoteInput }
  | { kind: "createBatch"; input: CreateBatchInput }
);

export type QueuedOperationInput =
  | { kind: "advanceStage"; batchId: string; input: AdvanceStageInput }
  | { kind: "abTopUp"; batchId: string; input: AbTopUpInput }
  | { kind: "addNote"; batchId: string; input: NoteInput }
  | { kind: "createBatch"; input: CreateBatchInput };

interface PonicaDB extends DBSchema {
  queue: {
    key: string;
    value: OfflineOperation;
    indexes: { "by-created": number };
  };
}

const DB_NAME = "ponica-offline";
/** v2: records carry the enqueuing `accountId`. v1 records are dropped on upgrade. */
const DB_VERSION = 2;
const STORE = "queue";

/**
 * Runtime caches written by the service worker. They hold authenticated API responses,
 * so they are account-scoped data and must be purged whenever the account changes.
 */
const RUNTIME_CACHE_NAMES = ["ponica-dashboard", "ponica-version"] as const;
const APP_CACHE_PREFIXES = ["ponica-"] as const;

let dbPromise: Promise<IDBPDatabase<PonicaDB>> | null = null;

function getDb(): Promise<IDBPDatabase<PonicaDB>> {
  if (!dbPromise) {
    dbPromise = openDB<PonicaDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion, _newVersion, transaction) {
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "id" });
          store.createIndex("by-created", "createdAt");
          return;
        }
        if (oldVersion < 2) {
          // Legacy v1 records carried no account binding. Replaying them under whichever
          // account happens to sign in next would leak one user's writes into another
          // account, so they are discarded rather than guessed at.
          void transaction.objectStore(STORE).clear();
        }
      },
    });
  }
  return dbPromise;
}

/** Account whose queue is currently replayable. `null` while signed out / anonymous. */
let activeAccountId: string | null = null;

/**
 * Bind the offline queue to the signed-in account (called from the session cache).
 * Passing `null` on sign-out stops any flush from touching the previous account's rows.
 */
export function setOfflineAccount(accountId: string | null): void {
  if (activeAccountId === accountId) return;
  activeAccountId = accountId;
  void refreshStatus();
}

export function getOfflineAccountId(): string | null {
  return activeAccountId;
}

export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export async function enqueueOperation(
  operation: QueuedOperationInput,
  accountId: string,
): Promise<string> {
  if (!accountId) {
    throw new Error("Cannot queue an offline write without a signed-in account.");
  }
  const id = crypto.randomUUID();
  const value = { ...operation, id, accountId, createdAt: Date.now() } as OfflineOperation;
  const db = await getDb();
  await db.put(STORE, value);
  await refreshStatus();
  return id;
}

export async function listQueue(): Promise<OfflineOperation[]> {
  const db = await getDb();
  return db.getAllFromIndex(STORE, "by-created");
}

/** Pending writes for one account (defaults to the signed-in account). */
export async function queueCount(accountId: string | null = activeAccountId): Promise<number> {
  if (!accountId) return 0;
  const db = await getDb();
  const all = await db.getAll(STORE);
  return all.filter((operation) => operation.accountId === accountId).length;
}

async function replay(operation: OfflineOperation): Promise<void> {
  switch (operation.kind) {
    case "advanceStage":
      await api.advanceStage(operation.batchId, operation.input);
      return;
    case "abTopUp":
      await api.abTopUp(operation.batchId, operation.input);
      return;
    case "addNote":
      await api.addNote(operation.batchId, operation.input);
      return;
    case "createBatch":
      await api.createBatch(operation.input);
      return;
  }
}

export interface FlushResult {
  sent: number;
  pending: number;
  failed: boolean;
}

let flushing = false;

/**
 * Replay every queued write of the current account in creation order. Network failure
 * stops the pass; a record that belongs to another account is skipped entirely.
 */
export async function flushQueue(): Promise<FlushResult> {
  const accountId = activeAccountId;
  if (flushing || isOffline() || !accountId) {
    return { sent: 0, pending: await queueCount(accountId), failed: false };
  }
  flushing = true;
  setStatus({ flushing: true });
  let sent = 0;
  let failed = false;
  try {
    const operations = await listQueue();
    const db = await getDb();
    for (const operation of operations) {
      // Never replay a write under a different account than the one that made it.
      if (operation.accountId !== accountId) continue;
      try {
        await replay(operation);
        await db.delete(STORE, operation.id);
        sent += 1;
        await refreshStatus();
      } catch (error) {
        if (isNetworkError(error)) {
          // Connection dropped again — keep the rest of the queue for the next flush.
          failed = true;
          break;
        }
        // A rejected write can never succeed on replay (e.g. stale stage): drop it so
        // the queue does not wedge forever. The UI will show the real server state.
        await db.delete(STORE, operation.id);
        await refreshStatus();
      }
    }
  } finally {
    flushing = false;
    setStatus({ flushing: false });
    await refreshStatus();
  }
  return { sent, pending: await queueCount(accountId), failed };
}

/* ------------------------------------------------------------------ */
/* Account-scoped purge (sign-out / account deletion / rejected session) */
/* ------------------------------------------------------------------ */

/** Delete the service-worker runtime caches that hold authenticated API snapshots. */
export async function purgeRuntimeCaches(): Promise<number> {
  if (typeof caches === "undefined") return 0;
  try {
    const names = await caches.keys();
    const removable = names.filter(
      (name) =>
        (RUNTIME_CACHE_NAMES as readonly string[]).includes(name) ||
        APP_CACHE_PREFIXES.some((prefix) => name.startsWith(prefix)),
    );
    const deleted = await Promise.all(removable.map((name) => caches.delete(name)));
    return deleted.filter(Boolean).length;
  } catch {
    return 0;
  }
}

/** Ask the active service worker to drop its runtime caches too (belt & braces). */
function requestServiceWorkerCachePurge(): void {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: "PURGE_CACHES" });
  } catch {
    /* no service worker / unsupported — the window purge above still runs */
  }
}

/** Clear the IndexedDB write queue (used on sign-out and account deletion). */
export async function purgeOfflineQueue(): Promise<void> {
  try {
    if (dbPromise) {
      const db = await dbPromise;
      db.close();
    }
  } catch {
    /* ignore a broken connection */
  }
  dbPromise = null;
  try {
    await deleteDB(DB_NAME);
  } catch {
    /* IndexedDB unavailable — nothing persisted to clear */
  }
  setStatus({ pending: 0 });
}

/**
 * Remove every account-scoped offline artifact: queue rows, service-worker runtime
 * caches and (via the service worker message) its in-memory/cache copies.
 */
export async function purgeOfflineData(): Promise<{ caches: number }> {
  requestServiceWorkerCachePurge();
  const [cachesPurged] = await Promise.all([purgeRuntimeCaches(), purgeOfflineQueue()]);
  return { caches: cachesPurged };
}

/* ------------------------------------------------------------------ */
/* Small external store so the shell can render an offline banner.      */
/* ------------------------------------------------------------------ */

export interface OfflineStatus {
  online: boolean;
  pending: number;
  flushing: boolean;
}

let status: OfflineStatus = {
  online: typeof navigator === "undefined" ? true : navigator.onLine !== false,
  pending: 0,
  flushing: false,
};

const listeners = new Set<() => void>();

export function getOfflineStatus(): OfflineStatus {
  return status;
}

export function subscribeOfflineStatus(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

function setStatus(patch: Partial<OfflineStatus>): void {
  const next = { ...status, ...patch };
  if (next.online === status.online && next.pending === status.pending && next.flushing === status.flushing) {
    return;
  }
  status = next;
  for (const listener of listeners) listener();
}

async function refreshStatus(): Promise<void> {
  try {
    const pending = await queueCount(activeAccountId);
    setStatus({ pending, online: navigator.onLine !== false });
  } catch {
    /* IndexedDB unavailable — nothing to report. */
  }
}

/** Wire online/offline listeners; returns a cleanup function. */
export function initOfflineSync(): () => void {
  if (typeof window === "undefined") return () => {};
  const onOnline = () => {
    setStatus({ online: true });
    void refreshStatus();
  };
  const onOffline = () => {
    setStatus({ online: false });
  };
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  setStatus({ online: navigator.onLine !== false });
  void refreshStatus();
  return () => {
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOffline);
  };
}
