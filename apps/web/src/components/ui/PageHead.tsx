import type { ReactNode } from "react";
import { useTranslation } from "@/lib/i18n";
import { AppLink } from "./TextLink";
import { cx } from "./cx";
import { IconChevronLeft } from "./icons";

export interface PageHeadProps {
  title: ReactNode;
  sub?: ReactNode;
  backTo?: string;
  action?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

/**
 * Finora page header: `.page-head` > `.page-head-main` (desktop-only `.page-back`
 * label + the single `h1.page-title` + `p.page-sub`) and `.page-head-side` for
 * the trailing control (segmented control, primary action).
 */
export function PageHead({ title, sub, backTo, action, className, ...rest }: PageHeadProps) {
  const { t } = useTranslation();
  return (
    <header className={cx("page-head", className)} data-testid={rest["data-testid"]}>
      <div className="page-head-main">
        {backTo ? (
          <AppLink to={backTo} className="page-back" aria-label={t("actions.back")}>
            <IconChevronLeft size={16} aria-hidden="true" />
            <span>{t("actions.back")}</span>
          </AppLink>
        ) : null}
        <h1 className="page-title">{title}</h1>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {action ? <div className="page-head-side">{action}</div> : null}
    </header>
  );
}
