import type { User, UserSettings } from "@ponica/shared";

/**
 * Bindings and vars available to the Worker. Everything except the optional vars is
 * provisioned by `wrangler.jsonc` (see the comments there and `.dev.vars.example`).
 */
export interface Env {
  /** D1 database — domain rows and sessions. */
  DB: D1Database;
  /** R2 bucket for plant photos (private, served through `/api/photos/*`). */
  PHOTOS: R2Bucket;
  /** KV — VAPID keys, release cache, rate limits. */
  KV: KVNamespace;
  /** Workers Static Assets binding for the built SPA. */
  ASSETS: Fetcher;
  /** Workers AI binding. Local dev should use `DEV_MOCK_AI=1`. */
  AI: Ai;

  /** Bundled app version, e.g. "1.0.0". */
  APP_VERSION: string;
  /** Workers AI vision model id, e.g. `@cf/google/gemma-4-26b-a4b-it`. */
  AI_VISION_MODEL: string;
  /** GitHub `owner/repo` used by the update checker. */
  UPSTREAM_REPO: string;

  /** Optional: PBKDF2 iteration count for password hashing (default 60 000). */
  PASSWORD_ITERATIONS?: string;
  /** Optional: "1" to return a deterministic mock AI scan. Never set in production. */
  DEV_MOCK_AI?: string;
  /** Optional reserved secret for deployments that want to rotate server-side secrets. */
  SESSION_SECRET?: string;
}

/** Authenticated user derived from the `ponica_session` cookie. */
export type AuthUser = User;

/** Hono app context: bindings, per-request variables, and typed helpers. */
export type AppEnv = {
  Bindings: Env;
  Variables: {
    /** Request time (epoch ms) captured once by middleware. */
    now: number;
    /** Signed-in account (owner or member), or null for anonymous requests. */
    user: AuthUser | null;
    /**
     * Owner account id that owns the shared household garden data. Domain routes
     * (systems/crops/batches/dashboard/AI/photos) must use this instead of `user.id`;
     * account-scoped routes (settings/push/account) keep using the account id.
     */
    dataUserId: string;
    /** SHA-256 hash of the presented session token, or null. */
    tokenHash: string | null;
  };
};

export interface LoadedSettings {
  settings: UserSettings;
}
