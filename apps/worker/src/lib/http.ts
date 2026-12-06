import type { Context } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import type { z } from "zod";
import type { AppEnv, AuthUser } from "../env.js";
import {
  SESSION_COOKIE,
  SESSION_COOKIE_HOST,
  isHttpsRequest,
  sessionCookieName,
  sessionCookieOptions,
} from "../services/sessions.js";
import { ApiError } from "./api-error.js";

export type AppContext = Context<AppEnv>;

/** Request timestamp captured once by middleware. */
export function nowOf(c: AppContext): number {
  return c.get("now");
}

export function requireUser(c: AppContext): AuthUser {
  const user = c.get("user");
  if (!user) throw new ApiError("AUTH_REQUIRED", "Sign in required.", 401);
  return user;
}

/**
 * Owner account id that owns the shared household garden data. Domain routes must scope
 * queries with this (not `requireUser(c).id`) so every household member sees one garden.
 */
export function requireDataUserId(c: AppContext): string {
  requireUser(c);
  const dataUserId = c.get("dataUserId");
  if (!dataUserId) throw new ApiError("AUTH_REQUIRED", "Sign in required.", 401);
  return dataUserId;
}

export function isSecureRequest(c: AppContext): boolean {
  return isHttpsRequest(c.req.url, c.req.header("x-forwarded-proto"));
}

export function setSessionCookie(c: AppContext, token: string): void {
  const secure = isSecureRequest(c);
  setCookie(c, sessionCookieName(secure), token, sessionCookieOptions(secure));
}

export function clearSessionCookie(c: AppContext): void {
  // Clear the transport-matching cookie. The `__Host-` prefix is only valid with
  // `Secure`, so over plain HTTP we must not emit a `__Host-` delete at all (Hono
  // throws); over HTTPS both names are cleared so a stale unprefixed cookie from an
  // older deployment cannot keep authenticating the browser after sign-out.
  const secure = isSecureRequest(c);
  if (secure) {
    deleteCookie(c, SESSION_COOKIE_HOST, { path: "/", secure: true });
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure });
}

/** Best-effort client IP for rate limiting. */
export function clientIp(c: AppContext): string {
  return (
    c.req.header("cf-connecting-ip") ??
    c.req.header("x-real-ip") ??
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

/** Turn a zod failure into the documented 400 INVALID_INPUT envelope. */
export function parseInput<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const path = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
  const message = issue ? `${path}${issue.message}` : "Invalid request body.";
  throw new ApiError("INVALID_INPUT", message, 400);
}

/**
 * Read a JSON request body. JSON endpoints reject `text/plain` (the classic HTML-form
 * CSRF vector) and malformed JSON with `400 INVALID_INPUT`.
 */
export async function readJson(c: AppContext): Promise<unknown> {
  const contentType = (c.req.header("content-type") ?? "").toLowerCase();
  if (contentType !== "" && !contentType.includes("application/json")) {
    throw new ApiError("INVALID_INPUT", "Content-Type must be application/json.", 400);
  }
  try {
    return (await c.req.json()) as unknown;
  } catch {
    throw new ApiError("INVALID_INPUT", "Request body must be valid JSON.", 400);
  }
}

/** Read + validate a JSON body in one step. */
export async function readBody<S extends z.ZodType>(
  c: AppContext,
  schema: S,
): Promise<z.infer<S>> {
  return parseInput(schema, await readJson(c));
}
