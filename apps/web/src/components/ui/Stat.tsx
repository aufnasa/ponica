import type { ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export interface StatProps extends TestIdProps {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  className?: string;
}

export function Stat({ label, value, hint, className, ...rest }: StatProps) {
  return (
    <div className={cx("stat", className)} data-testid={rest["data-testid"]}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint ? <span className="stat-hint">{hint}</span> : null}
    </div>
  );
}
