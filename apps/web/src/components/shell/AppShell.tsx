import { useEffect, useState } from "react";
import { Outlet, useRouterState } from "@tanstack/react-router";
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

interface RouteStaticData {
  titleKey?: string;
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

function LoginShell() {
  const { t, i18n } = useTranslation();
  useEffect(() => {
    document.title = `${t("nav.masuk")} · ${t("app.name")}`;
  }, [t, i18n.language]);
  return (
    <ToastProvider>
      <div className="app">
        <a className="skip-link" href="#main" data-testid="skip-link">
          {t("nav.skipToContent")}
        </a>
        <div className="app-main">
          <main
            id="main"
            className="page-wrap is-auth"
            tabIndex={-1}
            data-scroll-region="app-main"
          >
            <Outlet />
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}

function AuthenticatedShell() {
  const { t, i18n } = useTranslation();
  const titleKey = usePageTitleKey();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const session = useSession();
  const settings = session.data?.settings ?? null;
  const { preference, setPreference } = useTheme();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  // Warm the dashboard in the shell so the Hari Ini screen paints from cache.
  useDashboard();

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
      <div className="app" data-testid="app-shell">
        <a className="skip-link" href="#main" data-testid="skip-link">
          {t("nav.skipToContent")}
        </a>
        <Sidebar onQuickAdd={() => setQuickAddOpen(true)} />
        <div className="app-main">
          <Topbar titleKey={titleKey} />
          <main id="main" className="page-wrap" tabIndex={-1} data-scroll-region="app-main">
            <UpdateBanner />
            <OfflineBanner />
            <Outlet />
          </main>
          <Tabbar pathname={pathname} onQuickAdd={() => setQuickAddOpen(true)} />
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
