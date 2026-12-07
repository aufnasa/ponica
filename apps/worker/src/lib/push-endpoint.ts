/**
 * Web Push endpoint validation.
 *
 * A push subscription is untrusted browser input and the Worker later POSTs to it, so an
 * unchecked endpoint is an SSRF primitive (loopback/private hosts, credential-bearing
 * URLs, odd ports). Browsers only ever hand a page an endpoint on their own push
 * service, so a strict allowlist of the official services is both safe and sufficient.
 *
 * The same validation runs when the subscription is stored (`POST /api/push/subscribe`)
 * and again defensively before every outbound send in `services/web-push.ts`.
 */
export const PUSH_ENDPOINT_MAX_LENGTH = 600;

/**
 * Official browser push services (exact host or subdomain). FCM covers Chromium-based
 * browsers, Mozilla autopush covers Firefox, APNs covers Safari and WNS covers Edge.
 */
export const ALLOWED_PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
] as const;

/**
 * Chrome hands out some subscriptions on numbered `jmtN.google.com` shards (observed
 * `jmt17.google.com`, including Chrome on Android and pre-release channels). They are
 * Google-owned push hosts, so accept the exact shaped name — never all of `google.com`.
 */
const GOOGLE_PUSH_SHARD_HOST = /^jmt\d+\.google\.com$/;

export type PushEndpointValidation =
  | { ok: true; url: URL }
  | { ok: false; message: string };

const INVALID_URL_MESSAGE = "The push subscription endpoint is not a valid URL.";
const UNSUPPORTED_SERVICE_MESSAGE =
  "The push subscription endpoint must point at a supported push service.";

/** RFC 3986 / WHATWG IP literals: IPv4 dotted quad, IPv6 with brackets, or numeric-ish. */
function isIpLiteralHostname(hostname: string): boolean {
  if (hostname.startsWith("[") || hostname.includes(":")) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return true;
  // WHATWG parses legacy numeric hosts (0x7f.1, 2130706433, 127.1) into IPv4 too; a
  // fully numeric single label is never a push-service hostname.
  return /^\d+$/.test(hostname);
}

export function isAllowedPushHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.length === 0) return false;
  if (GOOGLE_PUSH_SHARD_HOST.test(host)) return true;
  return ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

/**
 * Validate a browser push endpoint. Returns the parsed URL on success and a
 * client-safe message on failure (the message never echoes the rejected input back).
 */
export function validatePushEndpoint(endpoint: unknown): PushEndpointValidation {
  if (typeof endpoint !== "string" || endpoint.length === 0) {
    return { ok: false, message: "The push subscription endpoint is required." };
  }
  if (endpoint.length > PUSH_ENDPOINT_MAX_LENGTH) {
    return {
      ok: false,
      message: `Push subscription endpoints must be at most ${PUSH_ENDPOINT_MAX_LENGTH} characters.`,
    };
  }

  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, message: INVALID_URL_MESSAGE };
  }

  if (url.protocol !== "https:") {
    return { ok: false, message: "Push subscription endpoints must use https." };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, message: "Push subscription endpoints must not contain credentials." };
  }
  if (url.port !== "" && url.port !== "443") {
    return {
      ok: false,
      message: "Push subscription endpoints must use the standard https port.",
    };
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (hostname.length === 0) return { ok: false, message: INVALID_URL_MESSAGE };
  if (isIpLiteralHostname(hostname)) {
    return { ok: false, message: "Push subscription endpoints must not be IP addresses." };
  }
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    return { ok: false, message: UNSUPPORTED_SERVICE_MESSAGE };
  }
  if (!isAllowedPushHost(hostname)) {
    return { ok: false, message: UNSUPPORTED_SERVICE_MESSAGE };
  }
  // A real subscription endpoint always carries a service-issued path; a bare origin is
  // never something the push service would hand a browser.
  if (url.pathname === "" || url.pathname === "/") {
    return {
      ok: false,
      message: "The push subscription endpoint is missing its subscription identifier.",
    };
  }
  return { ok: true, url };
}

export function isAllowedPushEndpoint(endpoint: unknown): boolean {
  return validatePushEndpoint(endpoint).ok;
}

/** How a stored subscription row may be claimed by the caller. */
export type PushSubscriptionClaim = "insert" | "update" | "conflict";

/**
 * Rebind guard: the same endpoint may only be reassigned by the account that already
 * owns it. A different account gets `conflict` (a 409 that never reveals the owner).
 */
export function pushSubscriptionClaimFor(
  existingUserId: string | null | undefined,
  callerUserId: string,
): PushSubscriptionClaim {
  if (!existingUserId) return "insert";
  return existingUserId === callerUserId ? "update" : "conflict";
}

/** 409 message for a rebind attempt; deliberately does not name the owning account. */
export const PUSH_SUBSCRIPTION_CONFLICT_MESSAGE =
  "This push subscription is already registered to another account.";

/** Per-account device cap for stored push subscriptions. */
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10;
