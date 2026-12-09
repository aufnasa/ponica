import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "./db/context.js";
import { loadUserSettings } from "./db/config.js";
import {
  countHouseholdMembers,
  deleteAccountCascade,
  deleteAccountScopedRows,
} from "./db/queries.js";
import type { Env } from "./env.js";
import { auditEvent } from "./lib/audit.js";
import { ApiError } from "./lib/api-error.js";
import { enforceRateLimit } from "./services/rate-limit.js";
import { SESSION_COOKIE } from "./services/sessions.js";
import worker from "./index.js";

/**
 * Regressions for Hono 5 behaviour at the real app boundary (the exported Worker, not a
 * hand-mounted sub-app): JSON 404s for `/api/*`, security headers on every API response,
 * the SPA fallback, the 204 delete path, `retry-after` on rate limits, and the fact that a
 * non-`Error` throw still becomes the 500 envelope instead of escaping the handler.
 */

vi.mock("./db/context.js", () => ({ getDb: vi.fn() }));

vi.mock("./db/config.js", () => ({
  loadUserSettings: vi.fn(),
  insertDefaultSettings: vi.fn(),
}));

vi.mock("./db/queries.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./db/queries.js")>();
  return {
    ...actual,
    countHouseholdMembers: vi.fn(),
    deleteAccountCascade: vi.fn(),
    deleteAccountScopedRows: vi.fn(),
  };
});

vi.mock("./lib/audit.js", () => ({ auditEvent: vi.fn(async () => {}) }));

vi.mock("./services/rate-limit.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./services/rate-limit.js")>();
  return { ...actual, enforceRateLimit: vi.fn() };
});

// Keep the real cookie names, but resolve any presented cookie to one session row.
vi.mock("./services/sessions.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./services/sessions.js")>();
  return { ...actual, hashSessionToken: vi.fn(async () => "token-hash") };
});

const OWNER_ROW = {
  id: "user-1",
  email: "owner@ponica.test",
  name: null,
  passwordHash: "pbkdf2-hash",
  isOwner: true,
  householdId: null,
  inviteTokenHash: null,
  inviteExpiresAt: null,
  createdAt: 0,
  updatedAt: 0,
};

function fakeDb() {
  return {
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => ({
            limit: async () => [{ user: OWNER_ROW, expiresAt: Date.now() + 60_000 }],
          }),
        }),
      }),
    }),
    delete: () => ({
      where: async () => ({ meta: { changes: 1 } }),
    }),
  };
}

const assetsFetch = vi.fn(
  async (_request: Request) => new Response("spa-shell", { headers: { "content-type": "text/html" } }),
);

const ENV = {
  DB: {} as D1Database,
  PHOTOS: {} as R2Bucket,
  KV: {} as KVNamespace,
  ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
  AI: {} as Ai,
  APP_VERSION: "1.0.0",
  AI_VISION_MODEL: "@cf/test/model",
  UPSTREAM_REPO: "owner/repo",
} as Env;

const ctx = {} as ExecutionContext;

function call(path: string, init: RequestInit = {}) {
  return worker.fetch(new Request(`https://ponica.test${path}`, init), ENV, ctx);
}

function authedCall(path: string, init: RequestInit = {}) {
  return call(path, {
    ...init,
    headers: { cookie: `${SESSION_COOKIE}=token`, ...(init.headers ?? {}) },
  });
}

beforeEach(() => {
  vi.mocked(getDb).mockReset().mockReturnValue(fakeDb() as never);
  vi.mocked(loadUserSettings).mockReset();
  vi.mocked(countHouseholdMembers).mockReset().mockResolvedValue(0);
  vi.mocked(deleteAccountCascade).mockReset().mockResolvedValue(undefined);
  vi.mocked(deleteAccountScopedRows).mockReset().mockResolvedValue(undefined);
  vi.mocked(auditEvent).mockReset().mockResolvedValue(undefined);
  vi.mocked(enforceRateLimit).mockReset().mockResolvedValue(undefined);
  assetsFetch.mockClear();
});

describe("API responses still carry the security headers", () => {
  it("adds them to a normal JSON response", async () => {
    const response = await call("/api/health");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, version: "1.0.0" });
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("strict-transport-security")).toContain("max-age=31536000");
  });

  it("adds them to a mapped error response", async () => {
    const response = await call("/api/settings");

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("API 404s", () => {
  it("returns the JSON envelope for `/api` and unknown `/api/*` paths", async () => {
    for (const path of ["/api", "/api/does-not-exist", "/api/batches/x/y/z"]) {
      const response = await call(path);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(await response.json()).toEqual({
        error: { code: "NOT_FOUND", message: "Not found." },
      });
      expect(assetsFetch).not.toHaveBeenCalled();
    }
  });

  it("delegates everything outside `/api` to the assets binding (SPA deep links)", async () => {
    const response = await call("/batches/abc/scan");

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("spa-shell");
    expect(assetsFetch).toHaveBeenCalledTimes(1);
    const forwarded = assetsFetch.mock.calls[0]?.[0] as Request;
    expect(new URL(forwarded.url).pathname).toBe("/batches/abc/scan");
  });
});

describe("204 responses", () => {
  it("deletes the account with an empty body and no JSON envelope", async () => {
    const response = await authedCall("/api/account", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirm: "DELETE" }),
    });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(countHouseholdMembers).toHaveBeenCalled();
    expect(deleteAccountCascade).toHaveBeenCalled();
    expect(deleteAccountScopedRows).not.toHaveBeenCalled();
    expect(auditEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ event: "account.deleted", userId: OWNER_ROW.id }),
      expect.any(Number),
    );
  });
});

describe("rate limiting", () => {
  it("forwards the retry window as both a header and a body field", async () => {
    vi.mocked(enforceRateLimit).mockRejectedValue(
      new ApiError("RATE_LIMITED", "Too many attempts. Try again later.", 429, 42),
    );

    const response = await authedCall("/api/push/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect(await response.json()).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Too many attempts. Try again later.",
        retryAfterSeconds: 42,
      },
    });
  });
});

describe("error mapping", () => {
  it("turns a non-Error throw into the 500 envelope instead of escaping the handler", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(loadUserSettings).mockImplementation((() => {
      // Hono 4 let a thrown string escape the request entirely; v5 routes it to onError.
      throw "boom";
    }) as never);

    const response = await authedCall("/api/settings");

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "INTERNAL", message: "Something went wrong. Please try again." },
    });
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
