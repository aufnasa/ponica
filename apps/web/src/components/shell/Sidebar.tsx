import { useRouterState } from "@tanstack/react-router";
import { useTranslation } from "@/lib/i18n";
import { useDashboard } from "@/lib/hooks";
import { formatDate } from "@/lib/format";
import { useLocale } from "@/lib/i18n";
import { AppLink } from "../ui/TextLink";
import { IconHome, IconPlant, IconPlus, IconSettings, IconSystems } from "../ui/icons";

export interface SidebarProps {
  onQuickAdd(): void;
}

const NAV_ITEMS = [
  { to: "/", labelKey: "nav.hariIni", icon: IconHome },
  { to: "/sistem", labelKey: "nav.sistem", icon: IconSystems },
  { to: "/tanam", labelKey: "nav.tanam", icon: IconPlant },
  { to: "/tetapan", labelKey: "nav.tetapan", icon: IconSettings },
] as const;

/** Desktop sidebar (≥ 56rem): brand, quick add CTA, primary nav, today summary, privacy. */
export function Sidebar({ onQuickAdd }: SidebarProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const dashboard = useDashboard();
  const due = dashboard.data?.tasks.length ?? 0;
  const activeBatches = dashboard.data?.batches.filter((batch) => batch.status === "active") ?? [];
  const nextHarvestAt = activeBatches.reduce<number | null>(
    (earliest, batch) => (earliest === null || batch.expectedHarvestAt < earliest ? batch.expectedHarvestAt : earliest),
    null,
  );
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isActive = (to: string) => (to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`));

  return (
    <aside className="site-nav" aria-label={t("nav.mainLabel")} data-testid="site-nav">
      <AppLink to="/" className="brand" aria-label={t("app.name")}>
        <img className="brand-tile" src="/icons/brand-tile.svg" width={34} height={34} alt="" />
        <span className="brand-wordmark">ponica</span>
      </AppLink>

      <button type="button" className="nav-cta" onClick={onQuickAdd}>
        <IconPlus size={18} />
        {t("nav.rekod")}
      </button>

      <nav aria-label={t("nav.mainLabel")}>
        <div className="nav-list">
          {NAV_ITEMS.map((item) => (
            <AppLink
              key={item.to}
              to={item.to}
              className="nav-link"
              aria-current={isActive(item.to) ? "page" : undefined}
            >
              <item.icon size={20} />
              {t(item.labelKey)}
            </AppLink>
          ))}
        </div>
      </nav>

      <div className="nav-summary">
        <p className="nav-summary-title">{t("nav.hariIni")}</p>
        <p>
          {due > 0
            ? t("status.needsAction") + " · " + String(due)
            : t("empty.tasksTitle")}
        </p>
        {nextHarvestAt !== null ? (
          <p>
            {t("timeline.harvest")} · <strong>{formatDate(nextHarvestAt, locale)}</strong>
          </p>
        ) : null}
      </div>

      <p className="nav-privacy">{t("app.privacy")}</p>
    </aside>
  );
}
