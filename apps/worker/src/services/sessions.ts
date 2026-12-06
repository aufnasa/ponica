import { bytesToBase64Url } from "../lib/base64url.js";

/**
 * Session tokens (implementation-notes §5): 32 random bytes, base64url encoded, 30-day
 * lifetime. Only the SHA-256 hash of the token is stored in D1; the raw token lives in
 * the HttpOnly `ponica_session` cookie.
 */
export const SESSION_COOKIE = "ponica_session";
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_TOKEN_BYTES = 32;

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function generateSessionToken(): string {
  const bytes = new Uint8Array(SESSION_TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function hashSessionToken(token: string): Promise<string> {
  return sha256Hex(token);
}

export function sessionExpiry(now: number): number {
  return now + SESSION_MAX_AGE_SECONDS * 1000;
}

/** Cookie attributes. `secure` is true whenever the request arrived over https. */
export function sessionCookieOptions(isSecure: boolean): {
  path: string;
  httpOnly: boolean;
  sameSite: "Lax";
  secure: boolean;
  maxAge: number;
} {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: isSecure,
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

export function isHttpsRequest(url: string, forwardedProto?: string | null): boolean {
  if ((forwardedProto ?? "").split(",")[0]?.trim().toLowerCase() === "https") return true;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}
