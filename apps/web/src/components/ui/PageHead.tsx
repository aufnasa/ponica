import type { ReactNode } from "react";
import { useTranslation } from "@/lib/i18n";
import { AppLink } from "./TextLink";
import { cx } from "./cx";
import { IconArrowLeft } from "./icons";

export interface PageHeadProps {
  title: ReactNode;
  sub?: ReactNode;
  backTo?: string;
  action?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

/** The single `<h1>` of a screen, with optional back affordance and trailing action. */
export function PageHead({ title, sub, backTo, action, className, ...rest }: PageHeadProps) {
  const { t } = useTranslation();
  return (
    <header className={cx("page-head", className)} data-testid={rest["data-testid"]}>
      {backTo ? (
        <AppLink to={backTo} className="page-back" aria-label={t("actions.back")}>
          <IconArrowLeft />
        </AppLink>
      ) : null}
      <div className="page-head-text">
        <h1 className="page-title">{title}</h1>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {action ? <div className="page-action">{action}</div> : null}
    </header>
  );
}
