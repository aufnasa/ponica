/// <reference lib="webworker" />
/**
 * Ponica service worker (Workbox injectManifest).
 * - precaches the app shell (self.__WB_MANIFEST)
 * - network-first runtime caching for the dashboard snapshot and /api/version
 * - navigation fallback to the precached index.html (offline shell)
 * - Web Push delivery + notification click focus/open
 * - SKIP_WAITING on message so the UpdateBanner can activate a waiting worker
 * - PURGE_CACHES on message so sign-out / account deletion can drop the account-scoped
 *   runtime caches (the app also deletes them directly; this is the service-worker side)
 */

import { ExpirationPlugin } from "workbox-expiration";
import {
  cleanupOutdatedCaches,
  matchPrecache,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { NetworkFirst } from "workbox-strategies";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision?: string | null }>;
};

const ONE_DAY = 24 * 60 * 60;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

/* ---- runtime data caches ------------------------------------------------ */

registerRoute(
  ({ url }) => url.pathname === "/api/dashboard",
  new NetworkFirst({
    cacheName: "ponica-dashboard",
    networkTimeoutSeconds: 6,
    plugins: [new ExpirationPlugin({ maxEntries: 4, maxAgeSeconds: ONE_DAY })],
  }),
  "GET",
);

registerRoute(
  ({ url }) => url.pathname === "/api/version",
  new NetworkFirst({
    cacheName: "ponica-version",
    networkTimeoutSeconds: 6,
    plugins: [new ExpirationPlugin({ maxEntries: 4, maxAgeSeconds: ONE_DAY })],
  }),
  "GET",
);

/* ---- navigation fallback (offline shell) -------------------------------- */

const navigationHandler = async (options: { request: Request }): Promise<Response> => {
  const cachedShell = await matchPrecache("index.html");
  if (cachedShell) return cachedShell;
  return fetch(options.request);
};

registerRoute(new NavigationRoute(navigationHandler));

/* ---- lifecycle ---------------------------------------------------------- */

// No automatic skipWaiting here: a new worker must WAIT so the in-flow UpdateBanner
// can offer "Muat semula" (registerType: "prompt"). On a first install there is no
// controller, so activation happens naturally.


self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/**
 * Runtime caches that can contain authenticated API responses. These are account-scoped
 * data: the app purges them on sign-out / account deletion (and the app-side purge also
 * calls `caches.delete` directly, so a stale worker cannot keep them alive).
 */
const RUNTIME_CACHE_NAMES = ["ponica-dashboard", "ponica-version"] as const;

async function purgeRuntimeCaches(): Promise<void> {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter(
        (name) =>
          (RUNTIME_CACHE_NAMES as readonly string[]).includes(name) ||
          name.startsWith("ponica-"),
      )
      .map((name) => caches.delete(name)),
  );
}

self.addEventListener("message", (event: ExtendableMessageEvent) => {
  const data = event.data as { type?: string } | null;
  if (data?.type === "SKIP_WAITING") {
    void self.skipWaiting();
  } else if (data?.type === "PURGE_CACHES") {
    event.waitUntil(purgeRuntimeCaches());
  }
});

/* ---- web push ----------------------------------------------------------- */

interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  kind?: "germinate" | "ab_topup" | "harvest" | "test";
  locale?: "ms" | "en";
}

const FALLBACK_COPY: Record<"ms" | "en", { title: string; body: string }> = {
  ms: { title: "Ponica", body: "Ada tugas dalam jadual anda hari ini." },
  en: { title: "Ponica", body: "Something is due in your schedule today." },
};

self.addEventListener("push", (event: PushEvent) => {
  event.waitUntil(
    (async () => {
      let payload: PushPayload = {};
      try {
        payload = (event.data?.json() as PushPayload) ?? {};
      } catch {
        const text = event.data?.text();
        if (text) payload = { body: text };
      }
      const locale = payload.locale === "en" ? "en" : "ms";
      const fallback = FALLBACK_COPY[locale];
      const title = payload.title ?? fallback.title;
      const body = payload.body ?? fallback.body;
      await self.registration.showNotification(title, {
        body,
        lang: locale,
        tag: payload.tag ?? "ponica-reminder",
        icon: "/icons/icon-192.png",
        badge: "/icons/favicon-32.png",
        data: { url: payload.url ?? "/", kind: payload.kind ?? "test" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event: NotificationEvent) => {
  event.notification.close();
  const data = event.notification.data as { url?: string } | undefined;
  const targetUrl = new URL(data?.url ?? "/", self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windowClients = (await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      })) as WindowClient[];

      for (const client of windowClients) {
        if (client.url === targetUrl) {
          await client.focus();
          return;
        }
      }
      for (const client of windowClients) {
        await client.focus();
        if (client.url !== targetUrl) await client.navigate(targetUrl).catch(() => null);
        return;
      }
      await self.clients.openWindow(targetUrl);
    })(),
  );
});
