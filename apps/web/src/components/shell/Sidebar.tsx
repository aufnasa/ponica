import { useRouterState } from "@tanstack/react-router";
import { useTranslation } from "@/lib/i18n";
import { useDashboard } from "@/lib/hooks";
import { formatDate } from "@/lib/format";
import { useLocale } from "@/lib/i18n";
import { AppLink } from "../ui/TextLink";
import {
  IconCalendar,
  IconChevronRight,
  IconHome,
  IconLock,
  IconPlant,
  IconPlus,
  IconSettings,
  IconSystems,
} from "../ui/icons";
import { BrandMark, BrandWordmark } from "./BrandMark";

export interface SidebarProps {
  onQuickAdd(): void;
}

const NAV_ITEMS = [
  { to: "/", labelKey: "nav.hariIni", icon: IconHome },
  { to: "/sistem", labelKey: "nav.sistem", icon: IconSystems },
  { to: "/tanam", labelKey: "nav.tanam", icon: IconPlant },
  { to: "/tetapan", labelKey: "nav.tetapan", icon: IconSettings },
] as const;

/**
 * Desktop navigation rail (≥ 56rem), following the shared shell's SiteNav:
 * deep-navy surface, brand + one primary action, the primary destinations, the
 * current day summary as an instrument card, and the self-hosted privacy line.
 */
export function Sidebar({ onQuickAdd }: SidebarProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const dashboard = useDashboard();
  const due = dashboard.data?.tasks.length ?? 0;
  const activeBatches = dashboard.data?.batches.filter((batch) => batch.status === "active") ?? [];
  const batchesTotal = dashboard.data?.batches.length ?? 0;
  const nextHarvestAt = activeBatches.reduce<number | null>(
    (earliest, batch) => (earliest === null || batch.expectedHarvestAt < earliest ? batch.expectedHarvestAt : earliest),
    null,
  );
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isActive = (to: string) => (to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`));

  return (
    <aside className="site-nav" aria-label={t("nav.mainLabel")} data-testid="site-nav">
      <AppLink to="/" className="site-brand" aria-label={t("app.name")}>
        <BrandMark />
        <span className="brand-text">
          <BrandWordmark className="brand-name" />
          <span className="brand-sub">{t("nav.brandSub")}</span>
        </span>
      </AppLink>

      <button type="button" className="btn btn--primary site-nav-cta" onClick={onQuickAdd}>
        <IconPlus size={18} />
        {t("nav.rekod")}
      </button>

      <nav className="site-nav-list" aria-label={t("nav.mainLabel")}>
        {NAV_ITEMS.map((item) => {
          const active = isActive(item.to);
          return (
            <AppLink
              key={item.to}
              to={item.to}
              className={`site-nav-item${active ? " is-active" : ""}`}
              aria-current={active ? "page" : undefined}
            >
              <span className="site-nav-icon" aria-hidden="true">
                <item.icon />
              </span>
              {t(item.labelKey)}
              <IconChevronRight className="site-nav-chevron" aria-hidden="true" />
            </AppLink>
          );
        })}
      </nav>

      <div className="site-nav-foot">
        <div className="site-year" role="status">
          <span className="site-year-head">
            {t("nav.hariIni")}
            <IconCalendar aria-hidden="true" />
          </span>
          <span className="site-year-value">
            {due > 0 ? `${t("status.needsAction")} · ${due}` : t("empty.tasksTitle")}
          </span>
          <span className="progress" aria-hidden="true">
            <span
              className="progress-fill"
              style={{ width: `${batchesTotal > 0 ? Math.round((activeBatches.length / batchesTotal) * 100) : 0}%` }}
            />
          </span>
          <span className="site-year-foot">
            <span>
              {t("status.active")} · {activeBatches.length}
            </span>
            <span>
              {nextHarvestAt !== null
                ? `${t("timeline.harvest")} · ${formatDate(nextHarvestAt, locale)}`
                : t("timeline.harvest") + " —"}
            </span>
          </span>
        </div>

        <p className="site-nav-privacy">
          <IconLock aria-hidden="true" />
          <span>{t("app.privacy")}</span>
        </p>
      </div>
    </aside>
  );
}
