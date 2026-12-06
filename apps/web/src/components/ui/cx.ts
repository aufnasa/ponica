import type { HTMLAttributes } from "react";

// The UI kit's own token-only styles (spinner, skeleton, stepper, date field,
// progress caption …). Imported here because every primitive imports `cx`, so
// the kit's shared CSS is loaded exactly once no matter which primitive a
// route code-splits through.
import "./ui.css";


/** Join conditional class names. */
export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

/** Every shared primitive accepts a QA test id and forwards it to its root element. */
export interface TestIdProps {
  "data-testid"?: string;
}

export type { HTMLAttributes };
