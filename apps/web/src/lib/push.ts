import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { getLocale } from "./i18n";
import i18n from "./i18n";
import { api, ApiError } from "./api";

/**
 * Web Push helpers. Nothing here runs automatically on load: permission is only
 * requested from an explicit user action (PushPrompt / Tetapan).
 */

export interface PushSubscriptionState {
  supported: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
}

export interface PushState extends PushSubscriptionState {
  busy: boolean;
  loading: boolean;
  error: string | null;
  /** iOS Safari tab: Web Push only works in the Home Screen web app. */
  iosNeedsInstall: boolean;
}

/** What the last test actually did; the Settings copy branches on it. */
export interface PushTestResult {
  sent: number;
  registered: number;
  failed: number;
  gone: number;
  stale: number;
}

const initialState: PushState = {
  supported: false,
  permission: "unsupported",
  subscribed: false,
  busy: false,
  loading: true,
  error: null,
  iosNeedsInstall: false,
};

let state: PushState = initialState;
const listeners = new Set<() => void>();

function setState(patch: Partial<PushState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isPushSupported(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window &&
    typeof navigator.serviceWorker.getRegistration === "function"
  );
}

function permissionState(): NotificationPermission | "unsupported" {
  if (!isPushSupported()) return "unsupported";
  return Notification.permission;
}

function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ presents as a Mac; touch points are the reliable tell.
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  const displayMode = window.matchMedia?.("(display-mode: standalone)").matches ?? false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayMode || iosStandalone;
}

/**
 * iOS gates Web Push on the Home Screen web app: a Safari tab exposes no usable push
 * path, even when `PushManager` exists. Tell the UI so it asks for installation instead
 * of offering a button that can only fail.
 */
export function needsIosInstall(): boolean {
  return isIosDevice() && !isStandaloneDisplay();
}

async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing) return existing;
  // `ready` never resolves when no worker is being installed (e.g. dev server).
  const timeout = new Promise<null>((resolve) => {
    window.setTimeout(() => resolve(null), 4_000);
  });
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

/** Current permission + subscription, without prompting. */
export async function refreshPushState(): Promise<PushState> {
  const iosNeedsInstall = needsIosInstall();
  const supported = isPushSupported();
  if (!supported) {
    setState({
      supported: false,
      permission: "unsupported",
      subscribed: false,
      loading: false,
      iosNeedsInstall,
    });
    return state;
  }
  try {
    const registration = await getRegistration();
    const subscription = registration ? await registration.pushManager.getSubscription() : null;
    setState({
      supported: true,
      permission: Notification.permission,
      subscribed: Boolean(subscription),
      loading: false,
      iosNeedsInstall,
    });
  } catch {
    setState({
      supported,
      permission: permissionState(),
      subscribed: false,
      loading: false,
      iosNeedsInstall,
    });
  }
  return state;
}

function base64UrlToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }
  return bytes;
}

function subscriptionKeys(subscription: PushSubscription): { p256dh: string; auth: string } | null {
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!p256dh || !auth) return null;
  return { p256dh, auth };
}

/** `true`/`false` when the browser exposes the key used, `null` when it does not. */
function subscriptionMatchesKey(subscription: PushSubscription, publicKey: string): boolean | null {
  const used = subscription.options?.applicationServerKey;
  if (!used) return null;
  const expected = base64UrlToUint8Array(publicKey);
  const actual = new Uint8Array(used);
  if (actual.length !== expected.length) return false;
  return actual.every((byte, index) => byte === expected[index]);
}

function subscribeWithKey(
  registration: ServiceWorkerRegistration,
  publicKey: string,
): Promise<PushSubscription> {
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToUint8Array(publicKey),
  });
}

/** Persist this browser subscription against the signed-in account (idempotent upsert). */
async function saveSubscription(subscription: PushSubscription): Promise<void> {
  const keys = subscriptionKeys(subscription);
  if (!keys) throw new Error("Push subscription keys are missing.");
  await api.subscribePush({
    endpoint: subscription.endpoint,
    keys,
    locale: getLocale(),
  });
}

/** Ask for permission and subscribe this device. Resolves false when blocked. */
export async function enablePush(): Promise<boolean> {
  if (!isPushSupported()) {
    setState({ supported: false, error: i18n.t("pwa.pushUnsupported") });
    return false;
  }
  setState({ busy: true, error: null });
  try {
    const permission = await Notification.requestPermission();
    setState({ permission });
    if (permission !== "granted") {
      setState({
        busy: false,
        error: permission === "denied" ? i18n.t("pwa.pushBlocked") : null,
      });
      return false;
    }

    const registration = await getRegistration();
    if (!registration) {
      setState({ busy: false, error: i18n.t("pwa.pushUnsupported") });
      return false;
    }

    const { publicKey } = await api.vapidPublicKey();
    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      // Re-register even when the browser already has a subscription: the worker's D1 row
      // may be missing (new deployment/database, or an earlier /push/subscribe failure).
      // If the stored VAPID key changed, the existing subscription was sealed with the old
      // key and can never deliver again — replace it instead of re-posting a dead row.
      if (subscriptionMatchesKey(existing, publicKey) === false) {
        await existing.unsubscribe().catch(() => undefined);
        await saveSubscription(await subscribeWithKey(registration, publicKey));
      } else {
        await saveSubscription(existing);
      }
      setState({ busy: false, subscribed: true, permission, iosNeedsInstall: false });
      return true;
    }

    const subscription = await subscribeWithKey(registration, publicKey);
    try {
      await saveSubscription(subscription);
    } catch (error) {
      // Never leave an orphan browser subscription that the server does not know about:
      // otherwise the UI looks "enabled" while every test returns zero devices.
      await subscription.unsubscribe().catch(() => undefined);
      throw error;
    }
    setState({ busy: false, subscribed: true, permission, iosNeedsInstall: false });
    return true;
  } catch (error) {
    setState({
      busy: false,
      error: error instanceof ApiError ? error.message : i18n.t("pwa.pushTestFailed"),
      iosNeedsInstall: needsIosInstall(),
    });
    return false;
  }
}

/** Remove this device's subscription (server row first, then local). */
export async function disablePush(): Promise<void> {
  if (!isPushSupported()) return;
  setState({ busy: true, error: null });
  try {
    const registration = await getRegistration();
    const subscription = registration ? await registration.pushManager.getSubscription() : null;
    if (subscription) {
      await api.unsubscribePush(subscription.endpoint).catch(() => undefined);
      await subscription.unsubscribe();
    }
    setState({ busy: false, subscribed: false, permission: permissionState() });
  } catch {
    setState({ busy: false, error: i18n.t("pwa.pushTestFailed") });
  }
}

/** Sends a real test notification through the worker (returns how many were sent). */
export async function sendTestPush(): Promise<PushTestResult> {
  const empty: PushTestResult = { sent: 0, registered: 0, failed: 0, gone: 0, stale: 0 };
  setState({ busy: true, error: null });
  try {
    const first = await api.testPush();
    if (first.sent > 0) {
      setState({ busy: false });
      return first;
    }

    const registration = await getRegistration();
    const subscription = registration ? await registration.pushManager.getSubscription() : null;
    if (!registration || !subscription) {
      setState({ busy: false, subscribed: false });
      return first;
    }

    // Three distinct failures, three distinct recoveries:
    //  - stale rows: they predate the current VAPID keypair, so the browser subscription
    //    was sealed with an old key. Only a fresh subscribe can fix it.
    //  - no rows: the server lost the row (new D1); re-post the existing subscription.
    //  - rows exist but delivery failed: confirm the key the browser used; if it differs
    //    from the live public key, replace the subscription. Otherwise leave a still-valid
    //    subscription alone and let the copy explain the platform problem (iOS tab).
    if (first.stale > 0) {
      const { publicKey } = await api.vapidPublicKey();
      await subscription.unsubscribe().catch(() => undefined);
      await saveSubscription(await subscribeWithKey(registration, publicKey));
    } else if (first.registered === 0) {
      await saveSubscription(subscription);
    } else {
      const { publicKey } = await api.vapidPublicKey();
      if (subscriptionMatchesKey(subscription, publicKey) === false) {
        await subscription.unsubscribe().catch(() => undefined);
        await saveSubscription(await subscribeWithKey(registration, publicKey));
      } else {
        await saveSubscription(subscription);
      }
    }

    const retried = await api.testPush();
    setState({ busy: false, subscribed: true });
    return retried;
  } catch (error) {
    // An ApiError carries the worker's specific reason (endpoint rejected, rate limited,
    // expired session); a DOMException from subscribe() must not be shown raw.
    setState({
      busy: false,
      error: error instanceof ApiError ? error.message : i18n.t("pwa.pushTestFailed"),
    });
    return empty;
  }
}

export interface PushActions {
  supported: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
  busy: boolean;
  loading: boolean;
  error: string | null;
  iosNeedsInstall: boolean;
  enable(): Promise<boolean>;
  disable(): Promise<void>;
  test(): Promise<PushTestResult>;
}

/** Reactive push status + actions for Tetapan and PushPrompt. */
export function usePushState(): PushActions {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => state);

  useEffect(() => {
    void refreshPushState();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refreshPushState();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const enable = useCallback(() => enablePush(), []);
  const disable = useCallback(() => disablePush(), []);
  const test = useCallback(() => sendTestPush(), []);

  return useMemo(
    () => ({
      supported: snapshot.supported,
      permission: snapshot.permission,
      subscribed: snapshot.subscribed,
      busy: snapshot.busy,
      loading: snapshot.loading,
      error: snapshot.error,
      iosNeedsInstall: snapshot.iosNeedsInstall,
      enable,
      disable,
      test,
    }),
    [snapshot, enable, disable, test],
  );
}
