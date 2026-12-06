import type { HTMLAttributes } from "react";

/** Join conditional class names. */
export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

/** Every shared primitive accepts a QA test id and forwards it to its root element. */
export interface TestIdProps {
  "data-testid"?: string;
}

export type { HTMLAttributes };
