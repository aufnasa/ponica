import { bytesToBase64Url, base64UrlToBytes } from "../lib/base64url.js";

/**
 * PBKDF2-SHA256 password hashing (implementation-notes §5).
 *
 * Stored format (single TEXT column, self-describing so the iteration count can be
 * raised later without a migration):
 *
 *   pbkdf2-sha256$<iterations>$<salt base64url>$<derived key base64url>
 *
 * Per-user 16-byte salt, 32-byte derived key, constant-time comparison.
 */
export const PASSWORD_ALGORITHM = "pbkdf2-sha256";
// Cloudflare Workers' WebCrypto rejects PBKDF2 iteration counts above 100,000. A larger
// default (for example the OWASP 600,000 recommendation) throws at runtime and every auth
// request returns 500 in production, even though local `wrangler dev` accepts it. 100,000 is
// therefore the effective maximum here; the minimum stays lower so local/QA runs can trade
// strength for speed without ever exceeding the platform cap.
export const DEFAULT_PASSWORD_ITERATIONS = 100_000;
export const PASSWORD_MIN_ITERATIONS = 10_000;
export const PASSWORD_MAX_ITERATIONS = 100_000;
export const SALT_BYTES = 16;
export const DERIVED_KEY_BYTES = 32;
const DERIVED_KEY_BITS = DERIVED_KEY_BYTES * 8;

/** Parse `PASSWORD_ITERATIONS` from the environment, clamped to a sane range. */
export function resolvePasswordIterations(raw: string | undefined | null): number {
  if (raw === undefined || raw === null || raw.trim() === "") return DEFAULT_PASSWORD_ITERATIONS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_PASSWORD_ITERATIONS;
  return Math.min(PASSWORD_MAX_ITERATIONS, Math.max(PASSWORD_MIN_ITERATIONS, parsed));
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function deriveBits(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    keyMaterial,
    DERIVED_KEY_BITS,
  );
  return new Uint8Array(bits);
}

/** Compact, constant-time-ish byte comparison (equal length inputs required by design). */
export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0;
}

export async function hashPassword(
  password: string,
  iterations: number = DEFAULT_PASSWORD_ITERATIONS,
): Promise<string> {
  const rounds = Math.min(PASSWORD_MAX_ITERATIONS, Math.max(PASSWORD_MIN_ITERATIONS, iterations));
  const salt = randomBytes(SALT_BYTES);
  const derived = await deriveBits(password, salt, rounds);
  return [
    PASSWORD_ALGORITHM,
    String(rounds),
    bytesToBase64Url(salt),
    bytesToBase64Url(derived),
  ].join("$");
}

export interface ParsedPasswordHash {
  algorithm: string;
  iterations: number;
  salt: Uint8Array;
  hash: Uint8Array;
}

/** Parse a stored hash. Returns null for malformed rows (never throws). */
export function parsePasswordHash(stored: string | null | undefined): ParsedPasswordHash | null {
  if (!stored) return null;
  const parts = stored.split("$");
  if (parts.length !== 4) return null;
  const [algorithm = "", iterationsRaw = "", saltRaw = "", hashRaw = ""] = parts;
  if (algorithm !== PASSWORD_ALGORITHM) return null;
  const iterations = Number.parseInt(iterationsRaw, 10);
  if (!Number.isInteger(iterations) || iterations < 1) return null;
  try {
    const salt = base64UrlToBytes(saltRaw);
    const hash = base64UrlToBytes(hashRaw);
    if (salt.length !== SALT_BYTES || hash.length !== DERIVED_KEY_BYTES) return null;
    return { algorithm, iterations, salt, hash };
  } catch {
    return null;
  }
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const parsed = parsePasswordHash(stored);
  if (!parsed) return false;
  const derived = await deriveBits(password, parsed.salt, parsed.iterations);
  return constantTimeEqual(derived, parsed.hash);
}

/**
 * Burn roughly the same PBKDF2 work when the account does not exist, so response
 * timing does not reveal whether an email is registered. Always returns false.
 */
export async function verifyPasswordAgainstDummy(
  password: string,
  iterations: number = DEFAULT_PASSWORD_ITERATIONS,
): Promise<false> {
  const rounds = Math.min(PASSWORD_MAX_ITERATIONS, Math.max(PASSWORD_MIN_ITERATIONS, iterations));
  const salt = new Uint8Array(SALT_BYTES);
  salt.fill(7);
  const derived = await deriveBits(password, salt, rounds);
  constantTimeEqual(derived, new Uint8Array(DERIVED_KEY_BYTES));
  return false;
}
