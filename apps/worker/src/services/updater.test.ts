import { describe, expect, it } from "vitest";
import {
  RELEASE_CACHE_KEY,
  RELEASE_CACHE_TTL_SECONDS,
  emptyVersionResponse,
  fetchLatestRelease,
  getVersionResponse,
  parseReleaseCache,
  parseReleasePayload,
  shouldRefreshCache,
  versionResponseFromCache,
  type KvLike,
  type ReleaseCache,
} from "./updater.js";

const NOW = Date.UTC(2027, 0, 12, 2, 0, 0);
const HOUR = 60 * 60 * 1000;

class FakeKv implements KvLike {
  store = new Map<string, string>();

  async get(key: string): Promise<string | null>;
  async get(key: string, type: "json"): Promise<unknown>;
  async get(key: string, type?: "json"): Promise<unknown> {
    const value = this.store.get(key);
    if (value === undefined) return null;
    return type === "json" ? JSON.parse(value) : value;
  }

  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }
}

function cache(overrides: Partial<ReleaseCache> = {}): ReleaseCache {
  return {
    latest: "v1.2.0",
    releaseUrl: "https://github.com/owner/ponica/releases/tag/v1.2.0",
    releaseNotes: "Fixes and a new dashboard card.",
    checkedAt: NOW - HOUR,
    etag: 'W/"abc123"',
    ...overrides,
  };
}

function fakeFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init);
  }) as typeof fetch;
}

function jsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("version response mapping", () => {
  it("reports an update only when the cached release is newer", () => {
    const newer = versionResponseFromCache("1.0.0", cache());
    expect(newer).toMatchObject({
      current: "1.0.0",
      latest: "v1.2.0",
      updateAvailable: true,
      checkedAt: cache().checkedAt,
    });
    expect(versionResponseFromCache("1.2.0", cache()).updateAvailable).toBe(false);
    expect(versionResponseFromCache("v1.2.0", cache()).updateAvailable).toBe(false);
    expect(versionResponseFromCache("2.0.0", cache()).updateAvailable).toBe(false);
  });

  it("is graceful with no cache or no latest tag", () => {
    const empty = emptyVersionResponse("1.0.0");
    expect(empty).toEqual({
      current: "1.0.0",
      latest: null,
      updateAvailable: false,
      releaseUrl: null,
      releaseNotes: null,
      checkedAt: null,
    });
    expect(versionResponseFromCache("1.0.0", null)).toEqual(empty);
    expect(versionResponseFromCache("1.0.0", cache({ latest: null }))).toEqual(empty);
  });

  it("refreshes the cache after 24 h", () => {
    expect(shouldRefreshCache(null, NOW)).toBe(true);
    expect(shouldRefreshCache(cache({ checkedAt: NOW - 23 * HOUR }), NOW)).toBe(false);
    expect(shouldRefreshCache(cache({ checkedAt: NOW - RELEASE_CACHE_TTL_SECONDS * 1000 }), NOW)).toBe(true);
  });

  it("parses only well-formed GitHub release payloads", () => {
    expect(parseReleasePayload({ tag_name: "v2.0.0", html_url: "u", body: "notes" })).toEqual({
      tag: "v2.0.0",
      url: "u",
      notes: "notes",
    });
    expect(parseReleasePayload({ tag_name: "" })).toBeNull();
    expect(parseReleasePayload({})).toBeNull();
    expect(parseReleasePayload(null)).toBeNull();
    expect(parseReleaseCache({ latest: "v1.0.0", checkedAt: 5 })).toMatchObject({
      latest: "v1.0.0",
      checkedAt: 5,
      etag: null,
    });
  });
});

describe("fetchLatestRelease", () => {
  it("sends a conditional request only when an ETag is known", async () => {
    const seen: Array<Record<string, string>> = [];
    const fetchImpl = fakeFetch(async (_url, init) => {
      seen.push((init?.headers ?? {}) as Record<string, string>);
      return jsonResponse({ tag_name: "v1.1.0", html_url: "u", body: "b" }, 200, { etag: 'W/"new"' });
    });
    const withEtag = await fetchLatestRelease(fetchImpl, "owner/ponica", 'W/"old"');
    expect(withEtag).toMatchObject({ kind: "ok", etag: 'W/"new"' });
    expect(seen[0]?.["if-none-match"]).toBe('W/"old"');
    await fetchLatestRelease(fetchImpl, "owner/ponica", null);
    expect(seen[1]?.["if-none-match"]).toBeUndefined();
  });

  it("reports 304, non-2xx, unparseable payloads and network failures distinctly", async () => {
    await expect(
      fetchLatestRelease(fakeFetch(async () => new Response(null, { status: 304 })), "o/p", "e"),
    ).resolves.toMatchObject({ kind: "not-modified" });
    await expect(
      fetchLatestRelease(fakeFetch(async () => new Response("nope", { status: 500 })), "o/p", null),
    ).resolves.toEqual({ kind: "error" });
    await expect(
      fetchLatestRelease(fakeFetch(async () => jsonResponse({ no: "tag" })), "o/p", null),
    ).resolves.toEqual({ kind: "error" });
    await expect(
      fetchLatestRelease(
        fakeFetch(async () => {
          throw new Error("offline");
        }),
        "o/p",
        null,
      ),
    ).resolves.toEqual({ kind: "error" });
  });
});

describe("getVersionResponse", () => {
  it("returns a fresh cache without a network call", async () => {
    const kv = new FakeKv();
    await kv.put(RELEASE_CACHE_KEY, JSON.stringify(cache()));
    let calls = 0;
    const response = await getVersionResponse({
      kv,
      fetcher: fakeFetch(async () => {
        calls += 1;
        return jsonResponse({});
      }),
      repo: "owner/ponica",
      appVersion: "1.0.0",
      now: NOW,
    });
    expect(calls).toBe(0);
    expect(response.latest).toBe("v1.2.0");
    expect(response.updateAvailable).toBe(true);
  });

  it("refreshes a stale cache, stores the ETag, and returns the new release", async () => {
    const kv = new FakeKv();
    await kv.put(RELEASE_CACHE_KEY, JSON.stringify(cache({ checkedAt: NOW - 25 * HOUR })));
    const response = await getVersionResponse({
      kv,
      fetcher: fakeFetch(async () =>
        jsonResponse(
          { tag_name: "v1.3.0", html_url: "https://example.test/release", body: "Notes" },
          200,
          { etag: 'W/"fresh"' },
        ),
      ),
      repo: "owner/ponica",
      appVersion: "1.0.0",
      now: NOW,
    });
    expect(response).toEqual({
      current: "1.0.0",
      latest: "v1.3.0",
      updateAvailable: true,
      releaseUrl: "https://example.test/release",
      releaseNotes: "Notes",
      checkedAt: NOW,
    });
    const stored = parseReleaseCache(await kv.get(RELEASE_CACHE_KEY, "json"));
    expect(stored).toMatchObject({ latest: "v1.3.0", etag: 'W/"fresh"', checkedAt: NOW });
  });

  it("reuses the cached release when GitHub answers 304", async () => {
    const kv = new FakeKv();
    await kv.put(RELEASE_CACHE_KEY, JSON.stringify(cache({ checkedAt: NOW - 25 * HOUR })));
    const response = await getVersionResponse({
      kv,
      fetcher: fakeFetch(async () => new Response(null, { status: 304 })),
      repo: "owner/ponica",
      appVersion: "1.0.0",
      now: NOW,
    });
    expect(response.latest).toBe("v1.2.0");
    expect(response.checkedAt).toBe(NOW);
  });

  it("falls back to latest:null / updateAvailable:false on network failure", async () => {
    const kv = new FakeKv();
    const response = await getVersionResponse({
      kv,
      fetcher: fakeFetch(async () => {
        throw new Error("network down");
      }),
      repo: "owner/ponica",
      appVersion: "1.0.0",
      now: NOW,
    });
    expect(response).toEqual(emptyVersionResponse("1.0.0"));
    expect(kv.store.has(RELEASE_CACHE_KEY)).toBe(false);
  });
});
