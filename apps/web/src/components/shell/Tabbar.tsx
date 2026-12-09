import type { MouseEvent } from "react";
import { hapticSelection } from "@/lib/haptics";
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
 * Pushed screens keep the tab they came from highlighted — the platform tab-bar
 * behaviour. Without this, a detail screen (a batch, the AI scan) leaves every
 * tab grey, which reads as a web page rather than an app with a navigation stack.
 */
const TAB_PARENT = [
  { prefix: "/batch", to: "/" },
  { prefix: "/sistem", to: "/sistem" },
  { prefix: "/tanam", to: "/tanam" },
  { prefix: "/tetapan", to: "/tetapan" },
] as const;

function activeTabFor(pathname: string): string {
  if (pathname === "/") return "/";
  const parent = TAB_PARENT.find(
    (entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`),
  );
  return parent?.to ?? pathname;
}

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

/**
 * Mobile bottom bar (< 56rem), following the shared shell's TabBar: four destinations plus
 * the raised centre action. The add button is the only primary action on phones
 * and sits in the thumb zone.
 */
export function Tabbar({ pathname, onQuickAdd }: TabbarProps) {
  const { t } = useTranslation();
  const activeTab = activeTabFor(pathname);
  const isActive = (to: string) => to === activeTab;

  const first = TABS.slice(0, 2);
  const rest = TABS.slice(2);

  const selectTab = (event: MouseEvent<HTMLAnchorElement>) => {
    // Selection tick only when the destination actually changes; the platform
    // "re-tap to scroll to the top" path stays silent.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    hapticSelection();
  };

  const renderTab = (tab: (typeof TABS)[number]) => {
    const active = isActive(tab.to);
    return (
      <AppLink
        key={tab.to}
        to={tab.to}
        className={`tab${active ? " is-active" : ""}`}
        data-testid={tab.testId}
        aria-current={active ? "page" : undefined}
        onClick={active ? scrollActiveTabToTop : selectTab}
      >
        <tab.icon aria-hidden="true" />
        <span className="tab-label">{t(tab.labelKey)}</span>
      </AppLink>
    );
  };

  return (
    <nav className="tabbar" aria-label={t("nav.mainLabel")} data-testid="tabbar">
      <div className="tabbar-inner">
        {first.map(renderTab)}
        <div className="tab-add">
          <button
            type="button"
            className="tab-add-btn"
            onClick={onQuickAdd}
            data-testid="quick-add"
            aria-label={t("a11y.openQuickAdd")}
          >
            <IconPlus aria-hidden="true" />
          </button>
        </div>
        {rest.map(renderTab)}
      </div>
    </nav>
  );
}
