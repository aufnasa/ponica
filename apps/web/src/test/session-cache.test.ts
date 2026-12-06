/**
 * Offline session authority (security audit item 9).
 *
 * The cached session is only a boot snapshot for the offline PWA shell. These tests pin
 * the hardening: versioned envelope, `cachedAt`/TTL enforcement, refusal of legacy and
 * anonymous snapshots, and the sign-out purge path.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { SessionResponse, User } from "@ponica/shared";
import {
  cacheSession,
  purgeSessionAndOfflineData,
  readCachedSession,
  SESSION_CACHE_MAX_AGE_MS,
} from "@/lib/hooks";
import { getOfflineAccountId } from "@/lib/offline";

const SESSION_CACHE_KEY = "ponica.session";

const user: User = {
  id: "user-1",
  email: "owner@example.test",
  name: "Owner",
  isOwner: true,
  status: "active",
  createdAt: 1,
};

function session(authenticated = true): SessionResponse {
  return {
    authenticated,
    user: authenticated ? user : null,
    settings: authenticated
      ? {
          language: "ms",
          theme: "system",
          pushGerminate: true,
          pushAb: true,
          pushHarvest: true,
        }
      : null,
    hasUsers: true,
  };
}

afterEach(() => {
  window.localStorage.clear();
});

describe("cached session snapshot", () => {
  it("stores a versioned envelope with cachedAt and returns it while fresh", () => {
    cacheSession(session());
    const raw = window.localStorage.getItem(SESSION_CACHE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw ?? "{}") as { version?: number; cachedAt?: number };
    expect(parsed.version).toBe(2);
    expect(typeof parsed.cachedAt).toBe("number");
    expect(readCachedSession()?.user?.id).toBe("user-1");
  });

  it("refuses and deletes a snapshot older than the TTL", () => {
    cacheSession(session());
    const now = Date.now() + SESSION_CACHE_MAX_AGE_MS + 1;
    expect(readCachedSession(now)).toBeNull();
    expect(window.localStorage.getItem(SESSION_CACHE_KEY)).toBeNull();
  });

  it("refuses an unversioned legacy snapshot instead of upgrading it", () => {
    window.localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(session()));
    expect(readCachedSession()).toBeNull();
    expect(window.localStorage.getItem(SESSION_CACHE_KEY)).toBeNull();
  });

  it("refuses a stored anonymous snapshot", () => {
    window.localStorage.setItem(
      SESSION_CACHE_KEY,
      JSON.stringify({ version: 2, cachedAt: Date.now(), session: session(false) }),
    );
    expect(readCachedSession()).toBeNull();
  });

  it("binds the offline queue account while signed in and clears it on sign-out", () => {
    cacheSession(session());
    expect(getOfflineAccountId()).toBe("user-1");
    cacheSession(null);
    expect(getOfflineAccountId()).toBeNull();
    expect(window.localStorage.getItem(SESSION_CACHE_KEY)).toBeNull();
  });
});

describe("purgeSessionAndOfflineData", () => {
  it("removes the cached session and account binding", async () => {
    cacheSession(session());
    expect(getOfflineAccountId()).toBe("user-1");
    await purgeSessionAndOfflineData();
    expect(getOfflineAccountId()).toBeNull();
    expect(window.localStorage.getItem(SESSION_CACHE_KEY)).toBeNull();
  });
});
