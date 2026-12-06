import { useTranslation } from "@/lib/i18n";
import { cx } from "./cx";
import { IconMinus, IconPlus } from "./icons";

export interface StepperProps {
  id: string;
  value: number;
  min: number;
  max: number;
  onChange(value: number): void;
  label: string;
  suffix?: string;
  className?: string;
  "data-testid"?: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Number field with 44 px minus/plus controls and a live value. Follows the
 * Finora field anatomy (`.field` label + control) with a token-only `.stepper`
 * control defined in ui.css; buttons expose descriptive aria-labels.
 */
export function Stepper({
  id,
  value,
  min,
  max,
  onChange,
  label,
  suffix,
  className,
  ...rest
}: StepperProps) {
  const { t } = useTranslation();
  const labelId = `${id}-label`;
  return (
    <div className={cx("field", className)} data-testid={rest["data-testid"]}>
      <span className="field-label" id={labelId}>
        {label}
      </span>
      <div className="stepper" role="group" aria-labelledby={labelId} id={id}>
        <button
          type="button"
          className="stepper-btn"
          onClick={() => onChange(clamp(value - 1, min, max))}
          disabled={value <= min}
          aria-label={`${t("a11y.decrease")} — ${label}`}
        >
          <IconMinus size={18} aria-hidden="true" />
        </button>
        <output className="stepper-value" aria-live="polite" aria-atomic="true">
          {value}
          {suffix ? ` ${suffix}` : ""}
        </output>
        <button
          type="button"
          className="stepper-btn"
          onClick={() => onChange(clamp(value + 1, min, max))}
          disabled={value >= max}
          aria-label={`${t("a11y.increase")} — ${label}`}
        >
          <IconPlus size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
