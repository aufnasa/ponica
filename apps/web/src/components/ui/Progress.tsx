import type { CSSProperties } from "react";
import { cx, type TestIdProps } from "./cx";

export interface ProgressProps extends TestIdProps {
  value: number;
  max: number;
  label: string;
  className?: string;
}

/**
 * Finora progress: `.progress > .progress-fill` driven by the inline `--value`
 * custom property, with the visible text in `.progress-caption` (state is never
 * colour alone). Ponica keeps the live `role="progressbar"` semantics on the
 * track: aria-valuenow is the real clamped value, the printed percentage may
 * exceed 100 for over-full caps exactly like Finora's contract.
 */
export function Progress({ value, max, label, className, ...rest }: ProgressProps) {
  const safeMax = max > 0 ? max : 1;
  const clamped = Math.min(Math.max(value, 0), safeMax);
  const width = Math.round((clamped / safeMax) * 100);
  const printed = Math.round((Math.max(value, 0) / safeMax) * 100);
  const fillStyle = { "--value": `${width}%` } as CSSProperties;
  return (
    <div className={cx("progress-wrap", className)} data-testid={rest["data-testid"]}>
      <span
        className="progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={clamped}
        aria-valuetext={`${printed}%`}
        aria-label={label}
        style={fillStyle}
      >
        <span className="progress-fill" style={fillStyle} />
      </span>
      <span className="progress-caption">
        <span>{label}</span>
        <strong>{printed}%</strong>
      </span>
    </div>
  );
}
