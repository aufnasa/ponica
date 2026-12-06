import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
  useParams,
} from "@tanstack/react-router";
import type { SessionResponse } from "@ponica/shared";
import { NotFoundPage } from "@/components/shell/NotFoundPage";
import { AppShell } from "@/components/shell/AppShell";
import { cacheSession, queryClient, readCachedSession, sessionQueryOptions } from "@/lib/hooks";

/**
 * Code-based route tree (frontend-contract §2). Pages are code-split; each page owns
 * its own `<h1>` via `<PageHead>`. The root guard resolves the session before any page
 * renders and redirects unauthenticated visitors to `/masuk`.
 */

async function resolveSession(): Promise<SessionResponse> {
  try {
    const session = await queryClient.ensureQueryData(sessionQueryOptions());
    cacheSession(session);
    return session;
  } catch {
    // Offline boot: trust the last authenticated session so the cached shell renders.
    const cached = readCachedSession();
    if (cached) {
      queryClient.setQueryData(sessionQueryOptions().queryKey, cached);
      return cached;
    }
    return { authenticated: false, user: null, settings: null, hasUsers: true };
  }
}

function RoutePending() {
  return (
    <div className="page">
      <div className="skeleton" role="status" aria-label="Loading">
        <span className="skeleton-line" style={{ height: "2rem", width: "55%" }} />
        <span className="skeleton-line" style={{ height: "1rem", width: "35%" }} />
      </div>
      <div className="skeleton" style={{ marginTop: "1.5rem" }}>
        <span className="skeleton-line" style={{ height: "7rem", width: "100%" }} />
        <span className="skeleton-line" style={{ height: "7rem", width: "100%" }} />
      </div>
    </div>
  );
}

const rootRoute = createRootRoute({
  component: AppShell,
  notFoundComponent: NotFoundPage,
  beforeLoad: async ({ location }) => {
    const session = await resolveSession();
    const isLoginRoute = location.pathname === "/masuk";
    if (!session.authenticated && !isLoginRoute) {
      throw redirect({ to: "/masuk" });
    }
    if (session.authenticated && isLoginRoute) {
      throw redirect({ to: "/" });
    }
    return { session };
  },
});

const hariIniRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  staticData: { titleKey: "nav.hariIni" },
  component: lazyRouteComponent(() => import("@/features/dashboard/HariIniPage")),
});

const systemsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sistem",
  staticData: { titleKey: "nav.sistem" },
  component: lazyRouteComponent(() => import("@/features/systems/SystemsPage")),
});

const systemDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sistem/$systemId",
  staticData: { titleKey: "nav.sistem" },
  component: lazyRouteComponent(() => import("@/features/systems/SystemDetailPage")),
});

const batchDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/batch/$batchId",
  staticData: { titleKey: "nav.batch" },
  component: lazyRouteComponent(() => import("@/features/batches/BatchDetailPage")),
});

const scanRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/batch/$batchId/scan",
  staticData: { titleKey: "nav.scan" },
  component: lazyRouteComponent(() => import("@/features/batches/ScanPage")),
});

const plantRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tanam",
  staticData: { titleKey: "nav.tanam" },
  component: lazyRouteComponent(() => import("@/features/crops/TanamPage")),
});

const addBatchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tanam/baharu",
  staticData: { titleKey: "nav.addBatch" },
  component: lazyRouteComponent(() => import("@/features/batches/AddBatchPage")),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tetapan",
  staticData: { titleKey: "nav.tetapan" },
  component: lazyRouteComponent(() => import("@/features/settings/SettingsPage")),
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/masuk",
  staticData: { titleKey: "nav.masuk" },
  component: lazyRouteComponent(() => import("@/features/auth/LoginPage")),
});

const notFoundRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$",
  staticData: { titleKey: "nav.notFound" },
  component: NotFoundPage,
});

const routeTree = rootRoute.addChildren([
  hariIniRoute,
  systemsRoute,
  systemDetailRoute,
  batchDetailRoute,
  scanRoute,
  plantRoute,
  addBatchRoute,
  settingsRoute,
  loginRoute,
  notFoundRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultPendingComponent: RoutePending,
  defaultPendingMs: 160,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

/** Route param helper for `/batch/$batchId` (and its children). Throws outside. */
export function useBatchId(): string {
  const params = useParams({ strict: false }) as { batchId?: string };
  if (!params.batchId) throw new Error("useBatchId must be used inside /batch/$batchId");
  return params.batchId;
}

/** Route param helper for `/sistem/$systemId`. Throws outside. */
export function useSystemId(): string {
  const params = useParams({ strict: false }) as { systemId?: string };
  if (!params.systemId) throw new Error("useSystemId must be used inside /sistem/$systemId");
  return params.systemId;
}

/**
 * Imperative navigation for hooks and handlers. Accepts app-relative paths with an
 * optional query string/hash (e.g. "/tanam/baharu?systemId=…"), which are split into
 * router `to`/`search`/`hash` so the target route actually matches.
 */
export function navigateTo(path: string): void {
  const url = new URL(path, window.location.origin);
  const search: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    search[key] = value;
  });
  const hasSearch = Object.keys(search).length > 0;
  void router.navigate({
    to: url.pathname as never,
    search: (hasSearch ? search : undefined) as never,
    hash: url.hash ? url.hash.slice(1) : undefined,
  });
}
