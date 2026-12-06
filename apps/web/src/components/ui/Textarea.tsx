import type { TextareaHTMLAttributes } from "react";
import { cx, type TestIdProps } from "./cx";

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & TestIdProps;

/** Finora multiline field (`.textarea`). */
export function Textarea({ className, ...rest }: TextareaProps) {
  return <textarea className={cx("textarea", className)} {...rest} />;
}
