import { createECDH, randomBytes } from "node:crypto";
import ece from "http_ece";
import { describe, expect, it } from "vitest";
import { base64UrlToBytes, bytesToBase64Url, utf8 } from "../lib/base64url.js";
import {
  VAPID_JWT_LIFETIME_SECONDS,
  VAPID_KV_KEY,
  WEB_PUSH_RECORD_SIZE,
  createVapidJwt,
  encryptWebPushPayload,
  generateVapidKeys,
  getOrCreateVapidKeys,
  parseVapidKeys,
  readVapidKeys,
  sendWebPush,
  vapidAuthorizationHeader,
  vapidSubjectFor,
  type KvStore,
  type PushPayload,
} from "./web-push.js";

const SUBJECT = "mailto:admin@ponica.test";
const NOW = 1_800_000_000_000;
const decoder = new TextDecoder();

// http_ece operates on Node Buffers (it calls Buffer#readUIntBE); the Worker itself never
// needs Buffer. Recover it from the global object without pulling in @types/node.
const NodeBuffer = (
  globalThis as unknown as { Buffer: { from(bytes: Uint8Array): Uint8Array } }
).Buffer;

function text(value: Uint8Array): string {
  return decoder.decode(value);
}

function jsonPart(part: string): Record<string, unknown> {
  return JSON.parse(text(base64UrlToBytes(part))) as Record<string, unknown>;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function readUint32Be(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fakeKv(): KvStore {
  const store = new Map<string, string>();
  return {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function receiverTarget() {
  const receiver = createECDH("prime256v1");
  receiver.generateKeys();
  const p256dh = receiver.getPublicKey("base64url", "uncompressed");
  const auth = bytesToBase64Url(randomBytes(16));
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  return { receiver, p256dh, auth, endpoint };
}

const TEST_PAYLOAD: PushPayload = {
  title: "Top-up AB",
  body: "Top-up AB untuk Sistem Balkoni hari ini.",
  url: "/batch/batch-1",
  tag: "ponica:ab_topup:batch-1",
  kind: "ab_topup",
  locale: "ms",
};

describe("VAPID keys", () => {
  it("generates a raw 65-byte uncompressed P-256 public key + private JWK", async () => {
    const keys = await generateVapidKeys(SUBJECT, NOW);
    const raw = base64UrlToBytes(keys.publicKey);
    expect(raw.length).toBe(65);
    expect(raw[0]).toBe(0x04);
    expect(keys.privateKeyJwk).toMatchObject({ kty: "EC", crv: "P-256" });
    expect(keys.privateKeyJwk.d).toBeTruthy();
    expect(keys.privateKeyJwk.x).toBeTruthy();
    expect(keys.privateKeyJwk.y).toBeTruthy();
    expect(keys.subject).toBe(SUBJECT);
    expect(keys.createdAt).toBe(NOW);
  });

  it("derives the default subject from the request host", () => {
    expect(vapidSubjectFor("https://ponica.example.workers.dev/api/push/vapid-public-key")).toBe(
      "mailto:admin@ponica.example.workers.dev",
    );
    expect(vapidSubjectFor("nonsense")).toBe("mailto:admin@ponica.local");
  });

  it("parses stored keys and rejects junk", async () => {
    const keys = await generateVapidKeys(SUBJECT, NOW);
    expect(parseVapidKeys(JSON.stringify(keys))).toMatchObject({ publicKey: keys.publicKey });
    expect(parseVapidKeys("not json")).toBeNull();
    expect(parseVapidKeys("{}")).toBeNull();
    expect(parseVapidKeys(null)).toBeNull();
  });

  it("bootstraps the keypair in KV once and reuses it", async () => {
    const kv = fakeKv();
    const first = await getOrCreateVapidKeys(kv, "https://ponica.test", NOW);
    const second = await getOrCreateVapidKeys(kv, "https://ponica.test", NOW + 1);
    expect(second.publicKey).toBe(first.publicKey);
    expect(second.privateKeyJwk).toEqual(first.privateKeyJwk);
    expect(second.subject).toBe("mailto:admin@ponica.test");
    const raw = await readVapidKeys(kv);
    expect(raw?.publicKey).toBe(first.publicKey);
    expect(await kv.get(VAPID_KV_KEY)).toContain("privateKeyJwk");
  });
});

describe("VAPID JWT (ES256)", () => {
  it("has the documented header, claims, and a signature verifiable with the public key", async () => {
    const keys = await generateVapidKeys(SUBJECT, NOW);
    const nowSeconds = Math.floor(NOW / 1000);
    const jwt = await createVapidJwt(keys, "https://fcm.googleapis.com", nowSeconds);
    const [headerPart = "", claimsPart = "", signaturePart = ""] = jwt.split(".");

    expect(jsonPart(headerPart)).toEqual({ typ: "JWT", alg: "ES256" });
    expect(jsonPart(claimsPart)).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: nowSeconds + VAPID_JWT_LIFETIME_SECONDS,
      sub: SUBJECT,
    });

    const publicKey = await crypto.subtle.importKey(
      "raw",
      base64UrlToBytes(keys.publicKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const signature = base64UrlToBytes(signaturePart);
    expect(signature.length).toBe(64); // raw r||s, not DER
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      signature,
      utf8(`${headerPart}.${claimsPart}`),
    );
    expect(valid).toBe(true);

    const tampered = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      signature,
      utf8(`${headerPart}.${claimsPart}.`),
    );
    expect(tampered).toBe(false);
  });

  it("builds the RFC 8292 Authorization header", async () => {
    const keys = await generateVapidKeys(SUBJECT, NOW);
    expect(vapidAuthorizationHeader(keys, "jwt-token")).toBe(
      `vapid t=jwt-token, k=${keys.publicKey}`,
    );
  });
});

describe("RFC 8291 aes128gcm payload encryption", () => {
  it("decrypts back to the payload with http_ece (independent implementation)", async () => {
    // Receiver keypair, exactly as a browser PushSubscription would provide it.
    const { receiver, p256dh, auth } = receiverTarget();
    const payloadText = JSON.stringify(TEST_PAYLOAD);

    const encrypted = await encryptWebPushPayload(
      { p256dh, auth },
      utf8(payloadText),
    );

    // RFC 8188 header: salt(16) || rs(4) || idlen(1) || keyid(65).
    const body = encrypted.body;
    expect(readUint32Be(body, 16)).toBe(WEB_PUSH_RECORD_SIZE);
    expect(body[20]).toBe(65);
    expect(bytesEqual(body.subarray(21, 86), encrypted.ephemeralPublicKey)).toBe(true);

    const decrypted = ece.decrypt(NodeBuffer.from(body), {
      version: "aes128gcm",
      privateKey: receiver,
      authSecret: auth,
    });
    expect(text(decrypted)).toBe(payloadText);
  });

  it("produces a different salt and ephemeral key per message", async () => {
    const { p256dh, auth } = receiverTarget();
    const first = await encryptWebPushPayload({ p256dh, auth }, utf8("a"));
    const second = await encryptWebPushPayload({ p256dh, auth }, utf8("a"));
    expect(toHex(first.salt)).not.toBe(toHex(second.salt));
    expect(toHex(first.ephemeralPublicKey)).not.toBe(toHex(second.ephemeralPublicKey));
  });

  it("rejects malformed subscription keys", async () => {
    await expect(
      encryptWebPushPayload({ p256dh: "AAAA", auth: "AAAA" }, new Uint8Array([1])),
    ).rejects.toThrow();
  });
});

describe("sendWebPush", () => {
  it("posts an encrypted aes128gcm request with a VAPID Authorization header", async () => {
    const keys = await generateVapidKeys(SUBJECT, NOW);
    const { receiver, p256dh, auth, endpoint } = receiverTarget();
    const captured: Array<{ url: string; init: RequestInit | undefined }> = [];
    const result = await sendWebPush(
      keys,
      { endpoint, p256dh, auth },
      TEST_PAYLOAD,
      {
        now: NOW,
        fetcher: async (url, init) => {
          captured.push({ url, init });
          return new Response(null, { status: 201 });
        },
      },
    );
    expect(result).toBe("ok");
    expect(captured).toHaveLength(1);
    const request = captured[0]!;
    expect(request.url).toBe(endpoint);
    const headers = request.init?.headers as Record<string, string>;
    expect(headers["content-encoding"]).toBe("aes128gcm");
    expect(headers["content-type"]).toBe("application/octet-stream");
    expect(headers.authorization).toMatch(/^vapid t=.+, k=[A-Za-z0-9_-]+$/);
    expect(headers.ttl).toBe("86400");
    const body = new Uint8Array(request.init?.body as ArrayBuffer);
    const decrypted = ece.decrypt(NodeBuffer.from(body), { version: "aes128gcm", privateKey: receiver, authSecret: auth });
    expect(JSON.parse(text(decrypted))).toEqual(TEST_PAYLOAD);
  });

  it("refuses an endpoint outside the official push-service allowlist without fetching", async () => {
    const keys = await generateVapidKeys(SUBJECT, NOW);
    const { p256dh, auth } = receiverTarget();
    let fetched = 0;
    for (const endpoint of [
      "https://push.example.com/endpoint/abc",
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://127.0.0.1/fcm/send/abc",
      "https://fcm.googleapis.com.evil.example/fcm/send/abc",
    ]) {
      const result = await sendWebPush(keys, { endpoint, p256dh, auth }, TEST_PAYLOAD, {
        now: NOW,
        fetcher: async () => {
          fetched += 1;
          return new Response(null, { status: 201 });
        },
      });
      expect(result).toBe("error");
    }
    expect(fetched).toBe(0);
  });

  it("posts with redirect manual (workerd rejects redirect error) and an abort signal", async () => {
    // Regression: `redirect: "error"` throws in the Workers runtime unless the
    // `fetch_redirect_error` compatibility flag is on. Every production push then failed
    // before the request left the Worker; the unit test would still pass in Node.
    const keys = await generateVapidKeys(SUBJECT, NOW);
    const { p256dh, auth, endpoint } = receiverTarget();
    let captured: RequestInit | undefined;
    const result = await sendWebPush(keys, { endpoint, p256dh, auth }, TEST_PAYLOAD, {
      now: NOW,
      fetcher: async (_url, init) => {
        captured = init;
        return new Response(null, { status: 201 });
      },
    });
    expect(result).toBe("ok");
    expect(captured?.redirect).toBe("manual");
    expect(captured?.signal).toBeInstanceOf(AbortSignal);
  });

  it("aborts an outbound request that exceeds the timeout", async () => {
    const keys = await generateVapidKeys(SUBJECT, NOW);
    const { p256dh, auth, endpoint } = receiverTarget();
    const result = await sendWebPush(keys, { endpoint, p256dh, auth }, TEST_PAYLOAD, {
      now: NOW,
      timeoutMs: 5,
      fetcher: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted by timeout")),
          );
        }),
    });
    expect(result).toBe("error");
  });

  it("maps 404/410 to `gone`, 401/403 to `auth`, and other failures to `error`", async () => {
    const keys = await generateVapidKeys(SUBJECT, NOW);
    const { p256dh, auth, endpoint } = receiverTarget();
    const target = { endpoint, p256dh, auth };
    await expect(
      sendWebPush(keys, target, TEST_PAYLOAD, {
        now: NOW,
        fetcher: async () => new Response(null, { status: 410 }),
      }),
    ).resolves.toBe("gone");
    await expect(
      sendWebPush(keys, target, TEST_PAYLOAD, {
        now: NOW,
        fetcher: async () => new Response(null, { status: 403 }),
      }),
    ).resolves.toBe("auth");
    await expect(
      sendWebPush(keys, target, TEST_PAYLOAD, {
        now: NOW,
        fetcher: async () => new Response(null, { status: 401 }),
      }),
    ).resolves.toBe("auth");
    await expect(
      sendWebPush(keys, target, TEST_PAYLOAD, {
        now: NOW,
        fetcher: async () => new Response(null, { status: 307 }),
      }),
    ).resolves.toBe("error");
    await expect(
      sendWebPush(keys, target, TEST_PAYLOAD, {
        now: NOW,
        fetcher: async () => new Response(null, { status: 500 }),
      }),
    ).resolves.toBe("error");
    await expect(
      sendWebPush(keys, target, TEST_PAYLOAD, {
        now: NOW,
        fetcher: async () => {
          throw new Error("network down");
        },
      }),
    ).resolves.toBe("error");
  });
});
