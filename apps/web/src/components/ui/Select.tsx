import type { SelectHTMLAttributes } from "react";
import { cx, type TestIdProps } from "./cx";
import { IconChevronDown } from "./icons";

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & TestIdProps;

/** Finora select: `.select-wrap > .select` + the decorative chevron glyph. */
export function Select({ className, children, ...rest }: SelectProps) {
  return (
    <span className="select-wrap">
      <select className={cx("select", className)} {...rest}>
        {children}
      </select>
      <IconChevronDown size={16} aria-hidden="true" />
    </span>
  );
}
