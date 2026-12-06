import type { ReactNode } from "react";
import { AppLink } from "./TextLink";
import { cx } from "./cx";
import { IconChevronRight } from "./icons";

export interface RowProps {
  as?: "button" | "link" | "div";
  to?: string;
  onClick?: () => void;
  tile?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  note?: ReactNode;
  chevron?: boolean;
  className?: string;
  "data-testid"?: string;
  "aria-label"?: string;
}

/** Standard list row: identity tile → text → figure → chevron. */
export function Row({
  as,
  to,
  onClick,
  tile,
  title,
  sub,
  value,
  note,
  chevron,
  className,
  ...rest
}: RowProps) {
  const kind = as ?? (to ? "link" : onClick ? "button" : "div");
  const showChevron = chevron ?? kind !== "div";

  const content = (
    <>
      {tile ? <span className="row-tile">{tile}</span> : null}
      <span className="row-text">
        <span className="row-title">{title}</span>
        {sub ? <span className="row-sub">{sub}</span> : null}
      </span>
      {value !== undefined || note !== undefined ? (
        <span className="row-figure">
          {value !== undefined ? <span className="row-value">{value}</span> : null}
          {note !== undefined ? <span className="row-note">{note}</span> : null}
        </span>
      ) : null}
      {showChevron ? (
        <span className="row-chevron" aria-hidden="true">
          <IconChevronRight />
        </span>
      ) : null}
    </>
  );

  if (kind === "link" && to) {
    return (
      <AppLink
        to={to}
        className={cx("row", "row--interactive", className)}
        data-testid={rest["data-testid"]}
        aria-label={rest["aria-label"]}
      >
        {content}
      </AppLink>
    );
  }
  if (kind === "button") {
    return (
      <button
        type="button"
        className={cx("row", "row--interactive", className)}
        onClick={onClick}
        data-testid={rest["data-testid"]}
        aria-label={rest["aria-label"]}
      >
        {content}
      </button>
    );
  }
  return (
    <div className={cx("row", className)} data-testid={rest["data-testid"]} aria-label={rest["aria-label"]}>
      {content}
    </div>
  );
}
