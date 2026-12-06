import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export type ChipTone = "leaf" | "water" | "sun" | "clay" | "sky" | "plum" | "slate";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement>, TestIdProps {
  selected?: boolean;
  tone?: ChipTone;
  children: ReactNode;
}

/** Selectable filter/tone chip; renders as a 44 px button with `aria-pressed`. */
export function Chip({
  selected = false,
  tone,
  children,
  className,
  type = "button",
  ...rest
}: ChipProps) {
  return (
    <button
      type={type}
      className={cx("chip", tone && `tone-${tone}`, selected && "is-selected", className)}
      aria-pressed={selected}
      {...rest}
    >
      {children}
    </button>
  );
}
