import type { InputHTMLAttributes } from "react";
import { cx, type TestIdProps } from "./cx";

export type InputProps = InputHTMLAttributes<HTMLInputElement> & TestIdProps;

export function Input({ className, ...rest }: InputProps) {
  return <input className={cx("input", className)} {...rest} />;
}
