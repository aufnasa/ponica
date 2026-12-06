import type { ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";
import { IconLeaf } from "./icons";

export interface EmptyStateProps extends TestIdProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

/** First-class empty state: icon tile, one sentence, one action. Never a blank card. */
export function EmptyState({ icon, title, description, action, className, ...rest }: EmptyStateProps) {
  return (
    <div className={cx("empty", className)} data-testid={rest["data-testid"]}>
      <span className="empty-icon" aria-hidden="true">
        {icon ?? <IconLeaf />}
      </span>
      <p className="empty-title">{title}</p>
      {description ? <p className="empty-desc">{description}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}
