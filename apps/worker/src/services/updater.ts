import { compareVersions, isNewerVersion, type VersionResponse } from "@ponica/shared";

/**
 * Self-hosted update check (technical spec §8.3): compare the bundled `APP_VERSION` with
 * the latest GitHub release, cached in KV for 24 h with an ETag revalidation and a
 * graceful `latest: null` fallback when the network fails.
 */
export const RELEASE_CACHE_KEY = "release_cache";
export const RELEASE_ETAG_KEY = "release_etag";
export const RELEASE_CACHE_TTL_SECONDS = 24 * 60 * 60;
export const RELEASE_ETAG_TTL_SECONDS = 7 * 24 * 60 * 60;
export const RELEASE_FETCH_TIMEOUT_MS = 4_000;

export interface ReleaseCache {
  latest: string | null;
  releaseUrl: string | null;
  releaseNotes: string | null;
  checkedAt: number;
  etag: string | null;
}

export interface ReleaseInfo {
  tag: string;
  url: string | null;
  notes: string | null;
}

export interface KvLike {
  get(key: string, type: "json"): Promise<unknown>;
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export type FetchLike = typeof fetch;

/** Empty version payload: used before the first successful check and on failure. */
export function emptyVersionResponse(current: string): VersionResponse {
  return {
    current,
    latest: null,
    updateAvailable: false,
    releaseUrl: null,
    releaseNotes: null,
    checkedAt: null,
  };
}

/** Pure row -> API response mapping; unit-tested for the update-available rule. */
export function versionResponseFromCache(current: string, cache: ReleaseCache | null): VersionResponse {
  if (!cache || !cache.latest) return emptyVersionResponse(current);
  return {
    current,
    latest: cache.latest,
    updateAvailable: isNewerVersion(cache.latest, current),
    releaseUrl: cache.releaseUrl,
    releaseNotes: cache.releaseNotes,
    checkedAt: cache.checkedAt,
  };
}

export function shouldRefreshCache(cache: ReleaseCache | null, now: number): boolean {
  if (!cache) return true;
  if (cache.checkedAt <= 0) return true;
  return now - cache.checkedAt >= RELEASE_CACHE_TTL_SECONDS * 1000;
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Validate + normalise a GitHub `releases/latest` payload. */
export function parseReleasePayload(payload: unknown): ReleaseInfo | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const tag = asStringOrNull(record.tag_name);
  if (!tag) return null;
  return {
    tag,
    url: asStringOrNull(record.html_url),
    notes: asStringOrNull(record.body),
  };
}

export function parseReleaseCache(raw: unknown): ReleaseCache | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const latest = asStringOrNull(record.latest);
  const checkedAt = typeof record.checkedAt === "number" ? record.checkedAt : 0;
  return {
    latest,
    releaseUrl: asStringOrNull(record.releaseUrl),
    releaseNotes: asStringOrNull(record.releaseNotes),
    checkedAt,
    etag: asStringOrNull(record.etag),
  };
}

/** Only 200/304 responses are cacheable; anything else falls back gracefully. */
export async function fetchLatestRelease(
  fetcher: FetchLike,
  repo: string,
  etag: string | null,
  timeoutMs = RELEASE_FETCH_TIMEOUT_MS,
): Promise<
  | { kind: "ok"; release: ReleaseInfo; etag: string | null }
  | { kind: "not-modified"; etag: string | null }
  | { kind: "error" }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      "user-agent": "ponica-worker",
    };
    if (etag) headers["if-none-match"] = etag;
    const response = await fetcher(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers,
      signal: controller.signal,
    });
    if (response.status === 304) {
      return { kind: "not-modified", etag: response.headers.get("etag") ?? etag };
    }
    if (!response.ok) return { kind: "error" };
    const release = parseReleasePayload(await response.json());
    if (!release) return { kind: "error" };
    return { kind: "ok", release, etag: response.headers.get("etag") };
  } catch {
    return { kind: "error" };
  } finally {
    clearTimeout(timer);
  }
}

async function readCache(kv: KvLike): Promise<ReleaseCache | null> {
  try {
    const raw = await kv.get(RELEASE_CACHE_KEY, "json");
    return parseReleaseCache(raw);
  } catch {
    return null;
  }
}

async function writeCache(kv: KvLike, cache: ReleaseCache): Promise<void> {
  await kv.put(RELEASE_CACHE_KEY, JSON.stringify(cache), {
    expirationTtl: RELEASE_CACHE_TTL_SECONDS,
  });
  if (cache.etag) {
    await kv.put(RELEASE_ETAG_KEY, cache.etag, { expirationTtl: RELEASE_ETAG_TTL_SECONDS });
  }
}

export interface VersionDeps {
  kv: KvLike;
  fetcher: FetchLike;
  repo: string;
  appVersion: string;
  now: number;
}

/**
 * GET /api/version implementation:
 * - a fresh (<24 h) cache is returned without touching the network;
 * - otherwise revalidate with the stored ETag (304 reuses the cached release);
 * - any network/parse failure returns `latest: null` and `updateAvailable: false`.
 */
export async function getVersionResponse(deps: VersionDeps): Promise<VersionResponse> {
  const current = deps.appVersion || "0.0.0";
  const cache = await readCache(deps.kv);
  if (!shouldRefreshCache(cache, deps.now)) {
    return versionResponseFromCache(current, cache);
  }
  const etag = cache?.etag ?? (await safeGet(deps.kv, RELEASE_ETAG_KEY));
  const result = await fetchLatestRelease(deps.fetcher, deps.repo, etag);
  if (result.kind === "not-modified" && cache?.latest) {
    const refreshed: ReleaseCache = { ...cache, checkedAt: deps.now, etag: result.etag ?? cache.etag };
    await writeCache(deps.kv, refreshed);
    return versionResponseFromCache(current, refreshed);
  }
  if (result.kind !== "ok") return emptyVersionResponse(current);
  const next: ReleaseCache = {
    latest: result.release.tag,
    releaseUrl: result.release.url,
    releaseNotes: result.release.notes,
    checkedAt: deps.now,
    etag: result.etag,
  };
  await writeCache(deps.kv, next);
  return versionResponseFromCache(current, next);
}

async function safeGet(kv: KvLike, key: string): Promise<string | null> {
  try {
    return await kv.get(key);
  } catch {
    return null;
  }
}

export { compareVersions };
