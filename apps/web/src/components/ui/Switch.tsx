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

/**
 * Finora switch row: `label.switch > .switch-text (.switch-title + .switch-sub) +
 * .switch-control > .switch-input + .switch-track`. The whole row is the hit
 * area (>= 56 px tall); the native checkbox keeps keyboard and AT semantics.
 */
export function Switch({ id, checked, onChange, label, description, className, ...rest }: SwitchProps) {
  return (
    <label className={cx("switch", className)} htmlFor={id}>
      <span className="switch-text">
        <span className="switch-title">{label}</span>
        {description ? <span className="switch-sub">{description}</span> : null}
      </span>
      <span className="switch-control">
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="switch-input"
          aria-checked={checked}
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          data-testid={rest["data-testid"]}
        />
        <span className="switch-track" aria-hidden="true" />
      </span>
    </label>
  );
}
