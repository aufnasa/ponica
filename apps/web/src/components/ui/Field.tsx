import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { cx } from "./cx";

export interface FieldProps {
  label: ReactNode;
  htmlFor: string;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}

/**
 * Finora field frame: `.field > .field-label` + the single control +
 * `.field-hint` / `.field-error`, with stable `${htmlFor}-hint` / `${htmlFor}-error`
 * ids. `aria-describedby` / `aria-invalid` are injected onto the single child
 * control unless the caller already set them explicitly.
 */
export function Field({ label, htmlFor, hint, error, children, className, ...rest }: FieldProps) {
  const hintId = `${htmlFor}-hint`;
  const errorId = `${htmlFor}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ");

  let control = children;
  if (isValidElement(children)) {
    const childProps = children.props as Record<string, unknown>;
    const injected: Record<string, unknown> = {};
    if (childProps["aria-describedby"] === undefined && describedBy) {
      injected["aria-describedby"] = describedBy;
    }
    if (childProps["aria-invalid"] === undefined && error) {
      injected["aria-invalid"] = true;
    }
    if (Object.keys(injected).length > 0) {
      control = cloneElement(children as ReactElement<Record<string, unknown>>, injected);
    }
  }

  return (
    <div className={cx("field", className)} data-testid={rest["data-testid"]}>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {control}
      {hint ? (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
