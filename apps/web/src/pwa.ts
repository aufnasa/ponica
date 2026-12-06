import { useSyncExternalStore } from "react";

/**
 * Service worker registration + update state.
 *
 * Registered manually against `/sw.js` (Workbox injectManifest output) instead of
 * `virtual:pwa-register`, whose runtime imports `workbox-window` — that package is not
 * a declared dependency of the web app, so the production build cannot resolve it.
 * Behaviour matches `registerType: "prompt"`: a waiting worker is surfaced in the
 * in-flow UpdateBanner, and the page only reloads after an explicit "Muat semula".
 * The app never reloads itself mid-form.
 */

export interface UpdateState {
  needRefresh: boolean;
  offlineReady: boolean;
  applying: boolean;
}

let state: UpdateState = { needRefresh: false, offlineReady: false, applying: false };
let registration: ServiceWorkerRegistration | null = null;
let registered = false;
let reloadWhenActivated = false;
let listenersBound = false;

const listeners = new Set<() => void>();

function setState(patch: Partial<UpdateState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function watchInstallingWorker(worker: ServiceWorker | null): void {
  if (!worker) return;
  worker.addEventListener("statechange", () => {
    if (worker.state === "installed" && navigator.serviceWorker.controller) {
      // A worker installed while a page is already controlled = update waiting.
      setState({ needRefresh: true });
    }
    if (worker.state === "activated" && !navigator.serviceWorker.controller) {
      setState({ offlineReady: true });
    }
  });
}

async function register(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  try {
    registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });

    if (registration.waiting && navigator.serviceWorker.controller) {
      setState({ needRefresh: true });
    }
    watchInstallingWorker(registration.installing);
    registration.addEventListener("updatefound", () => {
      watchInstallingWorker(registration?.installing ?? null);
    });

    if (!listenersBound) {
      listenersBound = true;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!reloadWhenActivated) return;
        reloadWhenActivated = false;
        window.location.reload();
      });
    }

    // Check for a new worker when the app regains focus (cheap; no polling).
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        void registration?.update().catch(() => {});
      }
    });
    void registration.update().catch(() => {});
  } catch {
    /* Service workers unavailable (private mode, unsupported browser, dev server). */
  }
}

export function registerServiceWorker(): void {
  // Vite dev serves no /sw.js (devOptions disabled), so registering would request index.html
  // and log a MIME-type error. The service worker is a production/PWA concern only.
  if (import.meta.env.DEV) return;
  if (registered || typeof window === "undefined") return;
  registered = true;
  if (document.readyState === "complete") {
    void register();
  } else {
    window.addEventListener("load", () => void register(), { once: true });
  }
}

export function getUpdateState(): UpdateState {
  return state;
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(subscribe, getUpdateState, getUpdateState);
}

/** Activate the waiting worker and reload once it takes control. */
export function applyUpdate(): void {
  setState({ applying: true });
  const waiting = registration?.waiting;
  if (waiting) {
    reloadWhenActivated = true;
    waiting.postMessage({ type: "SKIP_WAITING" });
    return;
  }
  window.location.reload();
}

/** Reload without activating a new worker (used when only /api/version reports newer). */
export function reloadPage(): void {
  window.location.reload();
}

export function dismissUpdate(): void {
  setState({ needRefresh: false });
}
