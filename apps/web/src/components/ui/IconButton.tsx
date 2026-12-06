import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, TestIdProps {
  label: string;
  icon: ReactNode;
  variant?: "ghost" | "secondary";
}

/**
 * Finora icon action: a 44 px `.icon-btn` with a mandatory `aria-label`.
 * `variant="secondary"` is the bordered control (`.icon-btn--bordered`);
 * the default is the quiet ghost action.
 */
export function IconButton({
  label,
  icon,
  variant = "ghost",
  className,
  type = "button",
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cx("icon-btn", variant === "secondary" && "icon-btn--bordered", className)}
      {...rest}
    >
      {icon}
    </button>
  );
}
