import { describe, expect, it } from "vitest";
import {
  DEFAULT_PASSWORD_ITERATIONS,
  PASSWORD_ALGORITHM,
  PASSWORD_MAX_ITERATIONS,
  constantTimeEqual,
  hashPassword,
  parsePasswordHash,
  resolvePasswordIterations,
  verifyPassword,
  verifyPasswordAgainstDummy,
} from "./password.js";

const FAST_ITERATIONS = 100_000;

describe("password hashing (PBKDF2-SHA256)", () => {
  it("stores a self-describing hash with the configured iteration count", async () => {
    const stored = await hashPassword("correct horse battery staple", FAST_ITERATIONS);
    const parts = stored.split("$");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe(PASSWORD_ALGORITHM);
    expect(parts[1]).toBe(String(FAST_ITERATIONS));
    // 16-byte salt and 32-byte derived key as base64url.
    expect(parts[2]).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(parts[3]).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("verifies the right password and rejects the wrong one", async () => {
    const stored = await hashPassword("sawi-hijau-123", FAST_ITERATIONS);
    await expect(verifyPassword("sawi-hijau-123", stored)).resolves.toBe(true);
    await expect(verifyPassword("sawi-hijau-124", stored)).resolves.toBe(false);
    await expect(verifyPassword("", stored)).resolves.toBe(false);
  });

  it("uses a fresh random salt per hash", async () => {
    const [first, second] = await Promise.all([
      hashPassword("same-password", FAST_ITERATIONS),
      hashPassword("same-password", FAST_ITERATIONS),
    ]);
    expect(first).not.toBe(second);
    expect(first.split("$")[2]).not.toBe(second.split("$")[2]);
  });

  it("rejects malformed or truncated stored hashes without throwing", async () => {
    expect(parsePasswordHash("")).toBeNull();
    expect(parsePasswordHash("plaintext")).toBeNull();
    expect(parsePasswordHash("pbkdf2-sha256$abc$salt$hash")).toBeNull();
    expect(parsePasswordHash("bcrypt$60000$AAAA$BBBB")).toBeNull();
    await expect(verifyPassword("x", "not-a-hash")).resolves.toBe(false);
    await expect(verifyPassword("x", null)).resolves.toBe(false);
  });

  it("parses PASSWORD_ITERATIONS with defaults and clamping", () => {
    expect(resolvePasswordIterations(undefined)).toBe(DEFAULT_PASSWORD_ITERATIONS);
    expect(resolvePasswordIterations("")).toBe(DEFAULT_PASSWORD_ITERATIONS);
    expect(resolvePasswordIterations("nope")).toBe(DEFAULT_PASSWORD_ITERATIONS);
    expect(resolvePasswordIterations("2500")).toBe(10_000);
    expect(resolvePasswordIterations("1")).toBe(10_000);
    expect(resolvePasswordIterations("99999999")).toBe(100_000);
  });

  it("never configures PBKDF2 above the Workers WebCrypto cap (100 000 iterations)", () => {
    // Exceeding this cap throws in the Workers runtime (HTTP 500 on sign-up/sign-in), even
    // though workerd/local `wrangler dev` accepts larger counts. Keep this regression guard.
    expect(PASSWORD_MAX_ITERATIONS).toBeLessThanOrEqual(100_000);
    expect(DEFAULT_PASSWORD_ITERATIONS).toBeLessThanOrEqual(PASSWORD_MAX_ITERATIONS);
  });

  it("constant-time comparison only matches equal byte arrays", () => {
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it("burns work for unknown accounts but always returns false", async () => {
    await expect(verifyPasswordAgainstDummy("whatever", FAST_ITERATIONS)).resolves.toBe(false);
  });
});
