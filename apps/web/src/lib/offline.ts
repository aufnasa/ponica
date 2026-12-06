import { openDB, type DBSchema, type IDBPDatabase } from "idb";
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
 */

export type OfflineOperation =
  | {
      id: string;
      kind: "advanceStage";
      batchId: string;
      input: AdvanceStageInput;
      createdAt: number;
    }
  | { id: string; kind: "abTopUp"; batchId: string; input: AbTopUpInput; createdAt: number }
  | { id: string; kind: "addNote"; batchId: string; input: NoteInput; createdAt: number }
  | { id: string; kind: "createBatch"; input: CreateBatchInput; createdAt: number };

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
const DB_VERSION = 1;
const STORE = "queue";

let dbPromise: Promise<IDBPDatabase<PonicaDB>> | null = null;

function getDb(): Promise<IDBPDatabase<PonicaDB>> {
  if (!dbPromise) {
    dbPromise = openDB<PonicaDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("by-created", "createdAt");
      },
    });
  }
  return dbPromise;
}

export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export async function enqueueOperation(operation: QueuedOperationInput): Promise<string> {
  const id = crypto.randomUUID();
  const value = { ...operation, id, createdAt: Date.now() } as OfflineOperation;
  const db = await getDb();
  await db.put(STORE, value);
  await refreshStatus();
  return id;
}

export async function listQueue(): Promise<OfflineOperation[]> {
  const db = await getDb();
  return db.getAllFromIndex(STORE, "by-created");
}

export async function queueCount(): Promise<number> {
  const db = await getDb();
  return db.count(STORE);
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

/** Replay every queued write in creation order. Network failure stops the pass. */
export async function flushQueue(): Promise<FlushResult> {
  if (flushing || isOffline()) {
    return { sent: 0, pending: status.pending, failed: false };
  }
  flushing = true;
  setStatus({ flushing: true });
  let sent = 0;
  let failed = false;
  try {
    const operations = await listQueue();
    const db = await getDb();
    for (const operation of operations) {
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
  return { sent, pending: status.pending, failed };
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
    const pending = await queueCount();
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
