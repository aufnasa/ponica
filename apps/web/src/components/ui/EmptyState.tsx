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

/**
 * Finora empty state: `.empty` > `.empty-icon` + `h2.empty-title` +
 * `p.empty-text` + `.empty-action`. One sentence, one action — never a blank card.
 */
export function EmptyState({ icon, title, description, action, className, ...rest }: EmptyStateProps) {
  return (
    <div className={cx("empty", className)} data-testid={rest["data-testid"]}>
      <span className="empty-icon" aria-hidden="true">
        {icon ?? <IconLeaf size={24} />}
      </span>
      <h2 className="empty-title">{title}</h2>
      {description ? <p className="empty-text">{description}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}
