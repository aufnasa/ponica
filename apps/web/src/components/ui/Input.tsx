import type { InputHTMLAttributes } from "react";
import { cx, type TestIdProps } from "./cx";

export type InputProps = InputHTMLAttributes<HTMLInputElement> & TestIdProps;

/** Finora text input (`.input`). Field typography/target height come from system.css. */
export function Input({ className, ...rest }: InputProps) {
  return <input className={cx("input", className)} {...rest} />;
}
