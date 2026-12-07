import {
  base64UrlToBytes,
  bytesToBase64Url,
  concatBytes,
  uint32be,
  utf8,
} from "../lib/base64url.js";
import { validatePushEndpoint } from "../lib/push-endpoint.js";

/**
 * Web Push implemented directly on Web Crypto (implementation-notes D7) — no `web-push`
 * npm package. Two pieces:
 *
 * 1. VAPID: an ES256 (P-256 ECDSA) JWT authorising the push service request. The P-256
 *    keypair is generated on first use and persisted in KV under `vapid_keys`.
 * 2. RFC 8291 payload encryption: ECDH P-256 + HKDF-SHA256 + AES-128-GCM in the
 *    `aes128gcm` content-encoding (RFC 8188 framing).
 *
 * The unit tests verify the JWT with the stored public key and decrypt the payload with
 * the `http_ece` devDependency, so the crypto is checked against an independent impl.
 */

export const VAPID_KV_KEY = "vapid_keys";
export const VAPID_JWT_LIFETIME_SECONDS = 12 * 60 * 60;
export const WEB_PUSH_RECORD_SIZE = 4096;
export const DEFAULT_PUSH_TTL_SECONDS = 24 * 60 * 60;
/** Outbound push POSTs must never hang the request/cron invocation. */
export const PUSH_REQUEST_TIMEOUT_MS = 5_000;

export interface VapidKeys {
  /** Raw uncompressed P-256 public key (65 bytes), base64url — served to browsers. */
  publicKey: string;
  /** Private JWK including `d`; only ever stored in KV. */
  privateKeyJwk: JsonWebKey;
  /** VAPID `sub` claim (mailto: or https:). */
  subject: string;
  createdAt: number;
}

/** Minimal KV surface so key bootstrap can be unit-tested with a fake. */
export interface KvStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface PushTarget {
  id?: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  kind: string;
  locale: string;
}

function bufferSource(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function vapidSubjectFor(siteUrl: string): string {
  try {
    const host = new URL(siteUrl).hostname;
    if (host) return `mailto:admin@${host}`;
  } catch {
    // fall through
  }
  return "mailto:admin@ponica.local";
}

/** Build the raw uncompressed point (0x04 || x || y) from an exported JWK. */
function publicKeyFromJwk(jwk: JsonWebKey): Uint8Array {
  if (!jwk.x || !jwk.y) throw new Error("P-256 JWK is missing x/y coordinates");
  return concatBytes(new Uint8Array([0x04]), base64UrlToBytes(jwk.x), base64UrlToBytes(jwk.y));
}

export async function generateVapidKeys(subject: string, now: number): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const privateKeyJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  return {
    publicKey: bytesToBase64Url(publicKeyFromJwk(publicJwk)),
    privateKeyJwk,
    subject,
    createdAt: now,
  };
}

export function parseVapidKeys(raw: string | null | undefined): VapidKeys | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<VapidKeys> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.publicKey !== "string" || parsed.publicKey.length === 0) return null;
    if (!parsed.privateKeyJwk || typeof parsed.privateKeyJwk !== "object") return null;
    if (typeof parsed.subject !== "string") return null;
    if (typeof parsed.createdAt !== "number") return null;
    return {
      publicKey: parsed.publicKey,
      privateKeyJwk: parsed.privateKeyJwk,
      subject: parsed.subject,
      createdAt: parsed.createdAt,
    };
  } catch {
    return null;
  }
}

export async function readVapidKeys(kv: KvStore): Promise<VapidKeys | null> {
  return parseVapidKeys(await kv.get(VAPID_KV_KEY));
}

/**
 * Read the persisted VAPID keypair or generate and persist one. We re-read after writing
 * so two concurrently warming isolates converge on the keypair both clients will see.
 */
export async function getOrCreateVapidKeys(
  kv: KvStore,
  siteUrl: string,
  now: number,
): Promise<VapidKeys> {
  const existing = await readVapidKeys(kv);
  if (existing) return existing;
  const generated = await generateVapidKeys(vapidSubjectFor(siteUrl), now);
  await kv.put(VAPID_KV_KEY, JSON.stringify(generated));
  return (await readVapidKeys(kv)) ?? generated;
}

async function importEcdsaPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
  ]);
}

/** ES256 VAPID JWT for one push endpoint (`aud` is the endpoint origin). */
export async function createVapidJwt(
  keys: VapidKeys,
  audience: string,
  nowSeconds: number,
): Promise<string> {
  const header = bytesToBase64Url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToBase64Url(
    utf8(
      JSON.stringify({
        aud: audience,
        exp: nowSeconds + VAPID_JWT_LIFETIME_SECONDS,
        sub: keys.subject,
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  const privateKey = await importEcdsaPrivateKey(keys.privateKeyJwk);
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    utf8(signingInput),
  );
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

export function vapidAuthorizationHeader(keys: VapidKeys, jwt: string): string {
  return `vapid t=${jwt}, k=${keys.publicKey}`;
}

/** HKDF-SHA256 deriveBits (extract + expand in one WebCrypto call). */
async function hkdf(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  lengthBits: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", bufferSource(ikm), "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: bufferSource(salt), info: bufferSource(info) },
    key,
    lengthBits,
  );
  return new Uint8Array(bits);
}

async function ephemeralEcdhPair(): Promise<{
  privateKey: CryptoKey;
  publicKeyRaw: Uint8Array;
}> {
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;
  const publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  return { privateKey: pair.privateKey, publicKeyRaw: publicKeyFromJwk(publicJwk) };
}

export interface EncryptedPushPayload {
  /** Complete RFC 8188 `aes128gcm` body: header || ciphertext+tag. */
  body: Uint8Array;
  salt: Uint8Array;
  ephemeralPublicKey: Uint8Array;
}

/**
 * Encrypt a push payload for one subscription (RFC 8291 §3).
 *
 *   shared   = ECDH(as_private, ua_public)
 *   ikm      = HKDF(auth_secret, shared, "WebPush: info\0" || ua_public || as_public, 32)
 *   prk      = HKDF-Extract(salt, ikm)
 *   cek      = HKDF-Expand(prk, "Content-Encoding: aes128gcm\0", 16)
 *   nonce    = HKDF-Expand(prk, "Content-Encoding: nonce\0", 12)
 *   body     = salt || rs(4096) || idlen(65) || as_public || AES-128-GCM(plaintext || 0x02)
 */
export async function encryptWebPushPayload(
  subscription: Pick<PushTarget, "p256dh" | "auth">,
  plaintext: Uint8Array,
): Promise<EncryptedPushPayload> {
  const userPublicKey = base64UrlToBytes(subscription.p256dh);
  const authSecret = base64UrlToBytes(subscription.auth);
  if (userPublicKey.length !== 65 || userPublicKey[0] !== 0x04) {
    throw new Error("Invalid p256dh public key");
  }
  if (authSecret.length !== 16) throw new Error("Invalid auth secret");

  const { privateKey, publicKeyRaw } = await ephemeralEcdhPair();
  const userKey = await crypto.subtle.importKey(
    "raw",
    bufferSource(userPublicKey),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: userKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      privateKey,
      256,
    ),
  );

  const authInfo = concatBytes(utf8("WebPush: info\0"), userPublicKey, publicKeyRaw);
  const ikm = await hkdf(sharedSecret, authSecret, authInfo, 256);

  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const cek = await hkdf(ikm, salt, utf8("Content-Encoding: aes128gcm\0"), 128);
  const nonce = await hkdf(ikm, salt, utf8("Content-Encoding: nonce\0"), 96);

  const aesKey = await crypto.subtle.importKey("raw", bufferSource(cek), "AES-GCM", false, [
    "encrypt",
  ]);
  // RFC 8188: the final record's plaintext ends with a 0x02 padding delimiter.
  const padded = concatBytes(plaintext, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: bufferSource(nonce) }, aesKey, bufferSource(padded)),
  );

  const header = concatBytes(
    salt,
    uint32be(WEB_PUSH_RECORD_SIZE),
    new Uint8Array([publicKeyRaw.length]),
    publicKeyRaw,
  );
  return { body: concatBytes(header, ciphertext), salt, ephemeralPublicKey: publicKeyRaw };
}

/**
 * `auth` is a 401/403 from the push service: the stored subscription was not created
 * with the VAPID keypair currently signing (or the key pair is otherwise rejected).
 * `gone` is 404/410 and means the row is stale. Both are permanent; `error` is not.
 */
export type PushSendResult = "ok" | "gone" | "auth" | "error";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SendPushOptions {
  fetcher?: FetchLike;
  now?: number;
  ttlSeconds?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
  /** Override the outbound timeout (tests use a short value). */
  timeoutMs?: number;
}

/**
 * Send one encrypted push message. `gone` means the subscription must be pruned.
 *
 * The endpoint is re-validated against the official push-service allowlist before any
 * network call, so a corrupted/tampered stored row can never turn a reminder run into an
 * SSRF request. The outbound POST disables redirects and is aborted after a short
 * timeout; any failure maps to `error` (or `gone` for 404/410).
 */
export async function sendWebPush(
  keys: VapidKeys,
  target: PushTarget,
  payload: PushPayload,
  options: SendPushOptions = {},
): Promise<PushSendResult> {
  const validation = validatePushEndpoint(target.endpoint);
  if (!validation.ok) return "error";
  const audience = validation.url.origin;
  const now = options.now ?? Date.now();
  let encrypted: EncryptedPushPayload;
  try {
    encrypted = await encryptWebPushPayload(target, utf8(JSON.stringify(payload)));
  } catch {
    return "error";
  }
  let jwt: string;
  try {
    jwt = await createVapidJwt(keys, audience, Math.floor(now / 1000));
  } catch {
    return "error";
  }
  const fetcher: FetchLike = options.fetcher ?? ((input, init) => fetch(input, init));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? PUSH_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetcher(target.endpoint, {
      method: "POST",
      // A push service never redirects; following one would move the request to an
      // origin the allowlist never approved. The Workers runtime rejects
      // `redirect: "error"` (it throws unless the `fetch_redirect_error` compatibility
      // flag is enabled), so ask for `manual` and let the 3xx fall through to `error`.
      redirect: "manual",
      signal: controller.signal,
      headers: {
        authorization: vapidAuthorizationHeader(keys, jwt),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(options.ttlSeconds ?? DEFAULT_PUSH_TTL_SECONDS),
        urgency: options.urgency ?? "normal",
      },
      body: bufferSource(encrypted.body),
    });
    if (!response.ok) {
      // The push service's body explains a rejected VAPID key or payload; it never
      // contains the subscription keys, so log it (truncated) for `wrangler tail`.
      const detail = await response.text().catch(() => "");
      console.error("push send failed", response.status, detail.slice(0, 200));
    }
    if (response.status === 404 || response.status === 410) return "gone";
    if (response.status === 401 || response.status === 403) return "auth";
    return response.ok ? "ok" : "error";
  } catch (error) {
    // A transport failure is not a stale subscription: log the cause so a local
    // `wrangler dev`/`tail` shows DNS/TLS/timeout problems instead of a silent zero.
    console.error(
      "push send threw",
      error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    );
    return "error";
  } finally {
    clearTimeout(timer);
  }
}
