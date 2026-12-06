import type { ReactNode } from "react";
import { cx } from "./cx";

export interface SectionProps {
  title: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  id?: string;
  className?: string;
  "data-testid"?: string;
}

/**
 * Finora section: `.section` > `.section-head` (`.section-title`, optional
 * `.section-meta` and `.section-action`) followed by the section body. The
 * action slot receives the caller's ready-made control (typically a
 * `TextLink`/`Button` already carrying `.section-action`).
 */
export function Section({ title, meta, action, children, id, className, ...rest }: SectionProps) {
  return (
    <section className={cx("section", className)} id={id} data-testid={rest["data-testid"]}>
      <div className="section-head">
        <h2 className="section-title">{title}</h2>
        {meta ? <span className="section-meta">{meta}</span> : null}
        {action}
      </div>
      {children}
    </section>
  );
}
