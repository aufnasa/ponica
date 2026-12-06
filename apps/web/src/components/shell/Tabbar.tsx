import type { MouseEvent } from "react";
import { useTranslation } from "@/lib/i18n";
import { AppLink } from "../ui/TextLink";
import { IconHome, IconPlant, IconPlus, IconSettings, IconSystems } from "../ui/icons";

export interface TabbarProps {
  pathname: string;
  onQuickAdd(): void;
}

const TABS = [
  { to: "/", labelKey: "nav.hariIni", icon: IconHome, testId: "tab-hari-ini", exact: true },
  { to: "/sistem", labelKey: "nav.sistem", icon: IconSystems, testId: "tab-sistem", exact: false },
  { to: "/tanam", labelKey: "nav.tanam", icon: IconPlant, testId: "tab-tanam", exact: false },
  { to: "/tetapan", labelKey: "nav.tetapan", icon: IconSettings, testId: "tab-tetapan", exact: false },
] as const;

/**
 * Re-tapping the already-active tab is the platform gesture for "take me back to the top"
 * (iOS tab bars, Android bottom nav). It must not push a duplicate history entry.
 */
function scrollActiveTabToTop(event: MouseEvent<HTMLAnchorElement>): void {
  event.preventDefault();
  const scroller = document.querySelector<HTMLElement>(".page-wrap");
  if (!scroller) return;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  scroller.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
}

/** Mobile bottom bar with the centred raised `+ Rekod` quick-add (not a tab route). */
export function Tabbar({ pathname, onQuickAdd }: TabbarProps) {
  const { t } = useTranslation();
  const isActive = (to: string) =>
    to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);

  const first = TABS.slice(0, 2);
  const rest = TABS.slice(2);

  return (
    <nav className="tabbar" aria-label={t("nav.mainLabel")} data-testid="tabbar">
      {first.map((tab) => (
        <AppLink
          key={tab.to}
          to={tab.to}
          className="tab"
          data-testid={tab.testId}
          aria-current={isActive(tab.to) ? "page" : undefined}
          onClick={isActive(tab.to) ? scrollActiveTabToTop : undefined}
        >
          <tab.icon size={22} />
          <span className="tab-label">{t(tab.labelKey)}</span>
        </AppLink>
      ))}
      <button
        type="button"
        className="tab tab--raised"
        onClick={onQuickAdd}
        data-testid="quick-add"
        aria-label={t("a11y.openQuickAdd")}
      >
        <span className="tab-fab" aria-hidden="true">
          <IconPlus size={24} />
        </span>
        <span className="tab-label">{t("nav.rekod")}</span>
      </button>
      {rest.map((tab) => (
        <AppLink
          key={tab.to}
          to={tab.to}
          className="tab"
          data-testid={tab.testId}
          aria-current={isActive(tab.to) ? "page" : undefined}
          onClick={isActive(tab.to) ? scrollActiveTabToTop : undefined}
        >
          <tab.icon size={22} />
          <span className="tab-label">{t(tab.labelKey)}</span>
        </AppLink>
      ))}
    </nav>
  );
}
