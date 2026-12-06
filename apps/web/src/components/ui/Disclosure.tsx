import type { ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export interface DisclosureProps extends TestIdProps {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}

export function Disclosure({ summary, children, defaultOpen = false, className, ...rest }: DisclosureProps) {
  return (
    <details className={cx("disclosure", className)} open={defaultOpen} data-testid={rest["data-testid"]}>
      <summary className="disclosure-summary">{summary}</summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}
