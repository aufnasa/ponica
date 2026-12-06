import type { ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";
import { IconChevronDown } from "./icons";

export interface DisclosureProps extends TestIdProps {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}

/**
 * Finora disclosure: native `details.disclosure > summary` (44 px+ hit area,
 * keyboard-operable by the platform) + `.disclosure-body`; the chevron rotates
 * from `[open]` state. No hover-only affordance.
 */
export function Disclosure({ summary, children, defaultOpen = false, className, ...rest }: DisclosureProps) {
  return (
    <details
      className={cx("disclosure", className)}
      open={defaultOpen}
      data-testid={rest["data-testid"]}
    >
      <summary>
        {summary}
        <IconChevronDown
          size={16}
          aria-hidden="true"
          className="disclosure-chevron"
        />
      </summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}
