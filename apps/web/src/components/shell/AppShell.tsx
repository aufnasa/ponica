import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { IconChevronLeft } from "@/components/ui/icons";
import { useTranslation, applyLocale, getLocale } from "@/lib/i18n";
import { useDashboard, useSession, queryClient } from "@/lib/hooks";
import { flushQueue, initOfflineSync } from "@/lib/offline";
import { toast, ToastProvider } from "@/lib/toast";
import { useTheme } from "@/lib/theme";
import { OfflineBanner } from "./OfflineBanner";
import { QuickAddSheet } from "./QuickAddSheet";
import { Sidebar } from "./Sidebar";
import { Tabbar } from "./Tabbar";
import { Topbar } from "./Topbar";
import { UpdateBanner } from "./UpdateBanner";
import { useEdgeSwipeBack } from "./useEdgeSwipeBack";
import "./nav-motion.css";

interface RouteStaticData {
  titleKey?: string;
}

/** Pushed screens get the shared top-bar back control; tab roots keep the brand. */
function backTargetFor(pathname: string): { to: string; labelKey: string } | null {
  const scan = /^\/batch\/([^/]+)\/scan$/.exec(pathname);
  if (scan?.[1]) return { to: `/batch/${scan[1]}`, labelKey: "nav.batch" };
  if (/^\/batch\/[^/]+$/.test(pathname)) return { to: "/", labelKey: "nav.hariIni" };
  if (/^\/sistem\/[^/]+$/.test(pathname)) return { to: "/sistem", labelKey: "nav.sistem" };
  if (pathname === "/tanam/baharu") return { to: "/tanam", labelKey: "nav.tanam" };
  return null;
}

/**
 * Stack depth for the directional navigation transition: tab roots are the bottom of
 * the stack, details are one level in, the AI scan is two. The depth is compared with
 * the previously committed screen to choose push / pop / tab (cross-fade).
 */
function routeDepth(pathname: string): number {
  if (/^\/batch\/[^/]+\/scan$/.test(pathname)) return 2;
  if (/^\/batch\/[^/]+$/.test(pathname)) return 1;
  if (/^\/sistem\/[^/]+$/.test(pathname)) return 1;
  if (pathname === "/tanam/baharu") return 1;
  return 0;
}

function usePageTitleKey(): string {
  return useRouterState({
    select: (state) => {
      const last = state.matches[state.matches.length - 1];
      const data = last?.staticData as RouteStaticData | undefined;
      return data?.titleKey ?? "nav.hariIni";
    },
  });
}

/** Bare chrome for `/masuk`: the auth screen owns the whole viewport. */
function LoginShell() {
  const { t, i18n } = useTranslation();
  useEffect(() => {
    document.title = `${t("nav.masuk")} · ${t("app.name")}`;
  }, [t, i18n.language]);

  // Signed out (or first visit): drop the previous account's cached domain data here, after
  // navigation, so no mounted query refetches with a dead session.
  useEffect(() => {
    queryClient.clear();
  }, []);
  return (
    <ToastProvider>
      <div className="auth-root" data-testid="auth-shell">
        <a className="skip-link" href="#main" data-testid="skip-link">
          {t("nav.skipToContent")}
        </a>
        <main id="main" className="page-wrap is-auth" tabIndex={-1} data-scroll-region="app-main">
          <Outlet />
        </main>
      </div>
    </ToastProvider>
  );
}

function AuthenticatedShell() {
  const { t, i18n } = useTranslation();
  const titleKey = usePageTitleKey();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const session = useSession();
  const settings = session.data?.settings ?? null;
  const { preference, setPreference } = useTheme();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);
  const routeRef = useRef<HTMLDivElement | null>(null);
  const dimRef = useRef<HTMLDivElement | null>(null);
  const revealRef = useRef<HTMLDivElement | null>(null);
  const previousDepthRef = useRef<number | null>(null);
  const skipEnterRef = useRef(false);
  // Scroll is remembered per screen, like a native navigation stack: tabs keep the
  // offset they were left at, a pushed screen always opens at the top.
  const scrollMemoryRef = useRef(new Map<string, number>());
  const scrollPathRef = useRef(pathname);
  const scrollTopRef = useRef(0);
  const [elevated, setElevated] = useState(false);
  // Warm the dashboard in the shell so the Hari Ini screen paints from cache.
  useDashboard();

  const back = backTargetFor(pathname);
  // A focused task flow (the AI scan) owns the whole screen: like a native capture
  // flow, it hides the tab bar so the primary action is the only bottom chrome.
  const focusFlow = /^\/batch\/[^/]+\/scan$/.test(pathname);
  const depth = routeDepth(pathname);
  const previousDepth = previousDepthRef.current;
  const direction: "push" | "pop" | "tab" =
    previousDepth === null || depth === previousDepth
      ? "tab"
      : depth > previousDepth
        ? "push"
        : "pop";
  const routeEnterClass = ["route-enter", `is-${direction}`, back ? "is-edge-back" : "", skipEnterRef.current ? "no-enter" : ""]
    .filter(Boolean)
    .join(" ");
  const swipeEnabled = Boolean(back) && depth > 0;

  // Interactive edge-swipe back shares the top-bar back target (mobile only).
  useEdgeSwipeBack({
    enabled: swipeEnabled,
    routeKey: pathname,
    targetRef: routeRef,
    scrollerRef: mainRef,
    dimRef,
    revealRef,
    onBack: () => {
      if (!back) return;
      // The swipe already animated this navigation; skip the enter transition.
      skipEnterRef.current = true;
      void navigate({ to: back.to as never });
    },
  });

  // Native stack behaviour: only the presentation changes (the scroll container is reused),
  // so the offset has to be swapped by hand. Going back or switching tabs restores the
  // offset that screen was left at; a newly pushed screen opens at the top.
  useLayoutEffect(() => {
    const main = mainRef.current;
    // Read the committed stack depth from the ref, not the render value: `previousDepth`
    // changes on later re-renders and would re-run this restore mid-scroll.
    const previousDepth = previousDepthRef.current;
    const isPush = previousDepth !== null && depth > previousDepth;
    previousDepthRef.current = depth;
    skipEnterRef.current = false;
    if (!main) return;

    // Park the screen we are leaving. The scroll listener below keeps `scrollTopRef` current,
    // which is the only reliable reading here: this commit has already swapped the content.
    if (scrollPathRef.current !== pathname) {
      scrollMemoryRef.current.set(scrollPathRef.current, scrollTopRef.current);
    }
    scrollPathRef.current = pathname;

    if (isPush) scrollMemoryRef.current.delete(pathname);
    const target = isPush ? 0 : (scrollMemoryRef.current.get(pathname) ?? 0);
    scrollTopRef.current = target;
    main.scrollTop = target;
    setElevated(target > 4);

    // A code-split screen or a query can paint a frame or two late, which clamps the
    // restore against the short placeholder. Re-apply while the offset is still short and
    // the user has not taken over the scroll.
    if (target === 0) return;
    let attempts = 0;
    let frame = 0;
    const reapply = () => {
      frame = 0;
      if (scrollPathRef.current !== pathname) return;
      if (Math.abs(main.scrollTop - target) < 2) return;
      main.scrollTop = target;
      scrollTopRef.current = main.scrollTop;
      attempts += 1;
      if (attempts < 4 && Math.abs(main.scrollTop - target) >= 2) frame = window.requestAnimationFrame(reapply);
    };
    frame = window.requestAnimationFrame(reapply);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [pathname, depth]);

  // Scroll edge effect: the top bar only gains elevation once content sits beneath it.
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    let frame = 0;
    const onScroll = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        scrollTopRef.current = main.scrollTop;
        setElevated(main.scrollTop > 4);
      });
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      main.removeEventListener("scroll", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    document.title = `${t(titleKey)} · ${t("app.name")}`;
  }, [titleKey, i18n.language, t]);

  // Server-stored preferences win on a new device (local choice is the fallback).
  useEffect(() => {
    if (!settings) return;
    if (settings.theme !== preference) setPreference(settings.theme, { syncServer: false });
  }, [settings, preference, setPreference]);

  useEffect(() => {
    if (!settings) return;
    if (getLocale() !== settings.language) applyLocale(settings.language);
  }, [settings]);

  // Offline queue: flush on boot and whenever the browser reconnects.
  useEffect(() => {
    let cancelled = false;
    const cleanup = initOfflineSync();
    const runFlush = async () => {
      const result = await flushQueue();
      if (cancelled || result.sent === 0) return;
      toast.success(i18n.t("pwa.synced", { count: result.sent }));
      void queryClient.invalidateQueries();
    };
    const onOnline = () => {
      void runFlush();
    };
    window.addEventListener("online", onOnline);
    if (navigator.onLine) void runFlush();
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      cleanup();
    };
  }, [i18n]);

  return (
    <ToastProvider>
      <div className={focusFlow ? "app is-focus-flow" : "app"} data-testid="app-shell">
        <a className="skip-link" href="#main" data-testid="skip-link">
          {t("nav.skipToContent")}
        </a>
        <Sidebar onQuickAdd={() => setQuickAddOpen(true)} />
        <div className="app-main">
          <Topbar
            titleKey={titleKey}
            elevated={elevated}
            backLabel={back ? t(back.labelKey) : undefined}
            onBack={back ? () => void navigate({ to: back.to as never }) : undefined}
          />
          {back ? (
            <div className="edge-back" ref={revealRef} aria-hidden="true">
              <span className="edge-back-glyph">
                <IconChevronLeft aria-hidden="true" />
              </span>
              <span className="edge-back-label">{t(back.labelKey)}</span>
            </div>
          ) : null}
          <main
            id="main"
            ref={mainRef}
            className="page-wrap"
            tabIndex={-1}
            data-scroll-region="app-main"
          >
            <div className="shell-notices">
              <UpdateBanner />
              <OfflineBanner />
            </div>
            {/* Keyed so each navigation mounts with its direction-aware enter transition. */}
            <div ref={routeRef} className={routeEnterClass} key={pathname}>
              <div className="edge-swipe-dim" ref={dimRef} aria-hidden="true" />
              <Outlet />
            </div>
          </main>
          {focusFlow ? null : (
            <Tabbar pathname={pathname} onQuickAdd={() => setQuickAddOpen(true)} />
          )}
        </div>
        <QuickAddSheet open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
      </div>
    </ToastProvider>
  );
}

/** Root layout: bare chrome for `/masuk`, full app shell for every other route. */
export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname === "/masuk") return <LoginShell />;
  return <AuthenticatedShell />;
}
