import { useTranslation } from "@/lib/i18n";
import { cx } from "./cx";
import { IconCalendar } from "./icons";
import { Input } from "./Input";

export interface DateFieldProps {
  id: string;
  value: string;
  onChange(value: string): void;
  label?: string;
  error?: string;
  max?: string;
  min?: string;
  className?: string;
  "data-testid"?: string;
}

/**
 * Native date input inside the Finora field anatomy, with a visible calendar
 * affordance (`.date-field` in ui.css) and the platform picker on touch.
 */
export function DateField({
  id,
  value,
  onChange,
  label,
  error,
  max,
  min,
  className,
  ...rest
}: DateFieldProps) {
  const { t } = useTranslation();
  const errorId = `${id}-error`;
  return (
    <div className={cx("field", className)} data-testid={rest["data-testid"]}>
      {label ? (
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
      ) : null}
      <div className="date-field">
        <Input
          id={id}
          type="date"
          value={value}
          max={max}
          min={min}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          aria-label={label ? undefined : t("a11y.date")}
        />
        <span className="date-field-icon" aria-hidden="true">
          <IconCalendar />
        </span>
      </div>
      {error ? (
        <p className="field-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
