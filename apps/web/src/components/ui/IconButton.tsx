import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, TestIdProps {
  label: string;
  icon: ReactNode;
  variant?: "ghost" | "secondary";
}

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
      className={cx(
        "icon-btn",
        variant === "secondary" && "icon-btn--secondary",
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  );
}
