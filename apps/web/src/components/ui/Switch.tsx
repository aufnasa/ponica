import type { ReactNode } from "react";
import { cx } from "./cx";

export interface SwitchProps {
  id: string;
  checked: boolean;
  onChange(checked: boolean): void;
  label: ReactNode;
  description?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

export function Switch({ id, checked, onChange, label, description, className, ...rest }: SwitchProps) {
  return (
    <label className={cx("switch", className)} htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="switch-input"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        data-testid={rest["data-testid"]}
      />
      <span className="switch-track" aria-hidden="true" />
      <span className="switch-text">
        <span className="switch-label">{label}</span>
        {description ? <span className="switch-desc">{description}</span> : null}
      </span>
    </label>
  );
}
