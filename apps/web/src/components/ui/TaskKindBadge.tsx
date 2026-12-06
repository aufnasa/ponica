import { useTranslation } from "@/lib/i18n";
import { cx, type TestIdProps } from "./cx";
import { IconDroplet, IconHarvest, IconSeedling } from "./icons";
import type { ReactNode } from "react";

export type TaskKind = "germinate" | "ab_topup" | "harvest";

const KIND_CLASS: Record<TaskKind, string> = {
  germinate: "is-germinate",
  ab_topup: "is-ab_topup",
  harvest: "is-harvest",
};

const KIND_KEY: Record<TaskKind, string> = {
  germinate: "taskKinds.germinate",
  ab_topup: "taskKinds.abTopup",
  harvest: "taskKinds.harvest",
};

const KIND_ICON: Record<TaskKind, ReactNode> = {
  germinate: <IconSeedling size={14} />,
  ab_topup: <IconDroplet size={14} />,
  harvest: <IconHarvest size={14} />,
};

export interface TaskKindBadgeProps extends TestIdProps {
  kind: TaskKind;
  className?: string;
}

export function TaskKindBadge({ kind, className, ...rest }: TaskKindBadgeProps) {
  const { t } = useTranslation();
  return (
    <span
      className={cx("task-kind-badge", KIND_CLASS[kind], className)}
      data-testid={rest["data-testid"]}
      data-kind={kind}
    >
      {KIND_ICON[kind]}
      {t(KIND_KEY[kind])}
    </span>
  );
}
