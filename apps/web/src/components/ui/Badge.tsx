import type { ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export type BadgeTone = "ok" | "warn" | "danger" | "info" | "leaf" | "neutral" | "jade";

/**
 * Legacy Ponica tone names map onto Finora's badge state classes; jade is the
 * one positive/action family, so `leaf` (the old Ponica positive tone) is the
 * jade badge. State is always printed as text too — never colour alone.
 */
const TONE_CLASS: Record<BadgeTone, string> = {
  ok: "is-ok",
  warn: "is-warn",
  danger: "is-danger",
  info: "is-info",
  leaf: "is-jade",
  jade: "is-jade",
  neutral: "is-neutral",
};

export interface BadgeProps extends TestIdProps {
  tone?: BadgeTone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}

export function Badge({ tone = "neutral", dot = false, children, className, ...rest }: BadgeProps) {
  return (
    <span
      className={cx("badge", TONE_CLASS[tone], dot && "badge--dot", className)}
      data-testid={rest["data-testid"]}
    >
      {children}
    </span>
  );
}
