import type { SelectHTMLAttributes } from "react";
import { cx, type TestIdProps } from "./cx";

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & TestIdProps;

export function Select({ className, children, ...rest }: SelectProps) {
  return (
    <select className={cx("select", className)} {...rest}>
      {children}
    </select>
  );
}
