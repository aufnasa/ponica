import type { ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export type BadgeTone = "ok" | "warn" | "danger" | "info" | "leaf" | "neutral";

export interface BadgeProps extends TestIdProps {
  tone?: BadgeTone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}

export function Badge({ tone = "neutral", dot = false, children, className, ...rest }: BadgeProps) {
  return (
    <span
      className={cx("badge", `is-${tone}`, dot && "badge--dot", className)}
      data-testid={rest["data-testid"]}
    >
      {children}
    </span>
  );
}
