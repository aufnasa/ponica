import { useTranslation } from "@/lib/i18n";
import { cx, type TestIdProps } from "./cx";

export type StatusState =
  | "ok"
  | "due"
  | "overdue"
  | "done"
  | "active"
  | "draft"
  | "needs_action"
  | "critical";

/** Finora badge tones: jade = positive, amber = near/due, red = over/critical. */
const STATE_CLASS: Record<StatusState, string> = {
  ok: "is-ok",
  due: "is-warn",
  overdue: "is-danger",
  done: "is-ok",
  active: "is-jade",
  draft: "is-neutral",
  needs_action: "is-warn",
  critical: "is-danger",
};

const STATE_KEY: Record<StatusState, string> = {
  ok: "status.ok",
  due: "status.due",
  overdue: "status.overdue",
  done: "status.done",
  active: "status.active",
  draft: "status.draft",
  needs_action: "status.needsAction",
  critical: "status.critical",
};

export interface StatusBadgeProps extends TestIdProps {
  state: StatusState;
  className?: string;
}

/** Canonical state text + colour. The label is always printed — never colour alone. */
export function StatusBadge({ state, className, ...rest }: StatusBadgeProps) {
  const { t } = useTranslation();
  return (
    <span
      className={cx("badge", STATE_CLASS[state], className)}
      data-testid={rest["data-testid"]}
      data-state={state}
    >
      {t(STATE_KEY[state])}
    </span>
  );
}
