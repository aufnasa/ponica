import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, TestIdProps {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "danger-solid";
  size?: "sm" | "md" | "lg";
  block?: boolean;
  loading?: boolean;
  icon?: ReactNode;
}

/**
 * Finora button contract: `.btn` + `.btn--primary/.btn--secondary/.btn--ghost/
 * .btn--danger` and the `--sm/--lg/--block` size modifiers. One 14 px label
 * size system-wide; only height, padding and radius change per size.
 */
/** `danger` is the soft red destructive action; `danger-solid` the filled one. */
export function Button({
  variant = "secondary",
  size = "md",
  block = false,
  loading = false,
  icon,
  className,
  children,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        "btn",
        `btn--${variant}`,
        size !== "md" && `btn--${size}`,
        block && "btn--block",
        loading && "btn--loading",
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="spinner" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}
