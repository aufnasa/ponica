import type { KeyboardEvent, ReactNode } from "react";
import { cx } from "./cx";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
}

export interface SegmentedProps<T extends string> {
  name: string;
  value: T;
  options: SegmentedOption<T>[];
  onChange(value: T): void;
  label?: string;
  className?: string;
  "data-testid"?: string;
}

/**
 * Finora segmented control: `.segmented > .segment(.is-active)`, wrapped in a
 * radio-group with roving tabindex and arrow-key navigation (Enter/Space
 * activate through the native button, never through hover).
 */
export function Segmented<T extends string>({
  name,
  value,
  options,
  onChange,
  label,
  className,
  ...rest
}: SegmentedProps<T>) {
  const selectAt = (index: number) => {
    const option = options[index];
    if (option) onChange(option.value);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = options.findIndex((option) => option.value === value);
    let next = index;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = (index + 1) % options.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = (index - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = options.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    selectAt(next);
    const target = options[next];
    if (target) {
      const element = event.currentTarget.querySelector<HTMLButtonElement>(
        `[data-value="${target.value}"]`,
      );
      element?.focus();
    }
  };

  return (
    <div
      className={cx("segmented", className)}
      role="radiogroup"
      aria-label={label ?? name}
      data-testid={rest["data-testid"]}
      onKeyDown={handleKeyDown}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-value={option.value}
            className={cx("segment", selected && "is-active")}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
