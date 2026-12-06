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

export function Section({ title, meta, action, children, id, className, ...rest }: SectionProps) {
  return (
    <section className={cx("section", className)} id={id} data-testid={rest["data-testid"]}>
      <div className="section-head">
        <h2 className="section-title">{title}</h2>
        {meta ? <div className="section-meta">{meta}</div> : null}
        {action ? <div className="section-action-wrap">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}
