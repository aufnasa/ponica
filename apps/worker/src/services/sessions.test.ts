import { describe, expect, it } from "vitest";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  generateSessionToken,
  hashSessionToken,
  isHttpsRequest,
  sessionCookieOptions,
  sessionExpiry,
} from "./sessions.js";

describe("session tokens", () => {
  it("generates 32 random bytes as a 43-character base64url token", () => {
    const token = generateSessionToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set([generateSessionToken(), generateSessionToken(), token]).size).toBe(3);
  });

  it("stores only a deterministic SHA-256 hex hash of the token", async () => {
    const token = generateSessionToken();
    const hash = await hashSessionToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    await expect(hashSessionToken(token)).resolves.toBe(hash);
    await expect(hashSessionToken(`${token}x`)).resolves.not.toBe(hash);
  });

  it("expires 30 days after creation", () => {
    const now = 1_800_000_000_000;
    expect(sessionExpiry(now)).toBe(now + 30 * 24 * 60 * 60 * 1000);
    expect(SESSION_MAX_AGE_SECONDS).toBe(2_592_000);
  });

  it("sets HttpOnly, SameSite=Lax, Path=/ and Secure only on https (api-contract)", () => {
    const secure = sessionCookieOptions(true);
    expect(secure).toMatchObject({
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
      secure: true,
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    const insecure = sessionCookieOptions(false);
    expect(insecure.secure).toBe(false);
    expect(SESSION_COOKIE).toBe("ponica_session");
  });

  it("detects https from the request URL or x-forwarded-proto", () => {
    expect(isHttpsRequest("https://ponica.example.workers.dev/api/auth/session")).toBe(true);
    expect(isHttpsRequest("http://localhost:8790/api/health")).toBe(false);
    expect(isHttpsRequest("http://localhost:8790/api/health", "https")).toBe(true);
    expect(isHttpsRequest("http://localhost:8790/api/health", "https, http")).toBe(true);
    expect(isHttpsRequest("not a url")).toBe(false);
  });
});
