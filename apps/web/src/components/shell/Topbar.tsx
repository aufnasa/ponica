import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "@/lib/i18n";
import { useDashboard } from "@/lib/hooks";
import { AppLink } from "../ui/TextLink";
import { IconBell } from "../ui/icons";
import { IconButton } from "../ui/IconButton";

export interface TopbarProps {
  titleKey: string;
  /** True once the page content has scrolled beneath the bar (scroll edge effect). */
  elevated?: boolean;
}

/** Mobile top bar: brand mark + current page name + reminder bell (dot only when due). */
export function Topbar({ titleKey, elevated = false }: TopbarProps) {
  const { t } = useTranslation();
  const dashboard = useDashboard();
  const navigate = useNavigate();
  const [dueCount, setDueCount] = useState(0);

  useEffect(() => {
    setDueCount(dashboard.data?.tasks.length ?? 0);
  }, [dashboard.data]);

  return (
    <header className={elevated ? "topbar is-elevated" : "topbar"} data-testid="topbar">
      <div className="topbar-inner">
        <AppLink to="/" className="brand" aria-label={t("app.name")}>
          <img className="brand-tile" src="/icons/brand-tile.svg" width={32} height={32} alt="" />
          <span className="brand-wordmark">ponica</span>
        </AppLink>
        <span className="topbar-title">{t(titleKey)}</span>
        <div className="topbar-actions">
          <span className="notif-btn">
            <IconButton
              label={dueCount > 0 ? t("a11y.notificationPending") : t("a11y.notifications")}
              icon={<IconBell />}
              onClick={() => {
                void navigate({ to: "/" });
              }}
              data-testid="topbar-notifications"
            />
            {dueCount > 0 ? <span className="notif-dot" aria-hidden="true" /> : null}
          </span>
        </div>
      </div>
    </header>
  );
}
