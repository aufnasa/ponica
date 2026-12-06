import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";

export type ChipTone = "leaf" | "water" | "sun" | "clay" | "sky" | "plum" | "slate" | "jade";

/** Legacy identity tone names map onto Finora's seven tone families. */
const TONE_FAMILY: Record<ChipTone, string> = {
  leaf: "jade",
  jade: "jade",
  water: "blue",
  sun: "amber",
  clay: "amber",
  sky: "cyan",
  plum: "violet",
  slate: "slate",
};

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement>, TestIdProps {
  selected?: boolean;
  tone?: ChipTone;
  children: ReactNode;
}

/**
 * Selectable filter chip — the interactive half of Finora's `.filters` contract
 * (`.filter` + `.is-active` for the current value). Renders as a 44 px button
 * with `aria-pressed`; identity tones are tint only, never state.
 */
export function Chip({
  selected = false,
  tone,
  children,
  className,
  type = "button",
  ...rest
}: ChipProps) {
  return (
    <button
      type={type}
      className={cx(
        "filter",
        selected && "is-active",
        tone && `tone-${TONE_FAMILY[tone]}`,
        className,
      )}
      aria-pressed={selected}
      {...rest}
    >
      {children}
    </button>
  );
}
