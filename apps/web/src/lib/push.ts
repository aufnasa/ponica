import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { getLocale } from "./i18n";
import i18n from "./i18n";
import { api } from "./api";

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
}

const initialState: PushState = {
  supported: false,
  permission: "unsupported",
  subscribed: false,
  busy: false,
  loading: true,
  error: null,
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
  const supported = isPushSupported();
  if (!supported) {
    setState({ supported: false, permission: "unsupported", subscribed: false, loading: false });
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
    });
  } catch {
    setState({ supported, permission: permissionState(), subscribed: false, loading: false });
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

    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      // Re-register even when the browser already has a subscription: the worker's D1 row
      // may be missing (new deployment/database, or an earlier /push/subscribe failure).
      await saveSubscription(existing);
      setState({ busy: false, subscribed: true, permission });
      return true;
    }

    const { publicKey } = await api.vapidPublicKey();
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToUint8Array(publicKey),
    });
    try {
      await saveSubscription(subscription);
    } catch (error) {
      // Never leave an orphan browser subscription that the server does not know about:
      // otherwise the UI looks "enabled" while every test returns zero devices.
      await subscription.unsubscribe().catch(() => undefined);
      throw error;
    }
    setState({ busy: false, subscribed: true, permission });
    return true;
  } catch {
    setState({ busy: false, error: i18n.t("pwa.pushTestFailed") });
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
export async function sendTestPush(): Promise<number> {
  setState({ busy: true, error: null });
  try {
    const first = await api.testPush();
    if (first.sent > 0) {
      setState({ busy: false });
      return first.sent;
    }

    // The browser has a local subscription but the server knows no device for this account
    // (fresh D1/deployment, or an earlier subscribe attempt failed after the browser
    // subscription was created). Re-register it once, then retry the test.
    const registration = await getRegistration();
    const subscription = registration ? await registration.pushManager.getSubscription() : null;
    if (subscription) {
      await saveSubscription(subscription);
      const retried = await api.testPush();
      setState({ busy: false, subscribed: true });
      return retried.sent;
    }
    setState({ busy: false, subscribed: false });
    return 0;
  } catch {
    setState({ busy: false, error: i18n.t("pwa.pushTestFailed") });
    return 0;
  }
}

export interface PushActions {
  supported: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
  busy: boolean;
  loading: boolean;
  error: string | null;
  enable(): Promise<boolean>;
  disable(): Promise<void>;
  test(): Promise<number>;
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
      enable,
      disable,
      test,
    }),
    [snapshot, enable, disable, test],
  );
}
