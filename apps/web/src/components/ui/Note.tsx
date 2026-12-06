import type { ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";
import { IconAlertCircle, IconAlertTriangle, IconCheckCircle, IconInfo } from "./icons";

export type NoteTone = "leaf" | "warn" | "danger" | "info" | "inset";

export interface NoteProps extends TestIdProps {
  tone?: NoteTone;
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}

const TONE_ICON: Record<NoteTone, ReactNode> = {
  leaf: <IconCheckCircle size={20} />,
  warn: <IconAlertTriangle size={20} />,
  danger: <IconAlertCircle size={20} />,
  info: <IconInfo size={20} />,
  inset: <IconInfo size={20} />,
};

export function Note({ tone = "inset", title, children, className, ...rest }: NoteProps) {
  return (
    <div
      className={cx("note", `note--${tone}`, className)}
      data-testid={rest["data-testid"]}
      role={tone === "danger" ? "alert" : undefined}
    >
      <span className="note-icon" aria-hidden="true">
        {TONE_ICON[tone]}
      </span>
      <div className="note-body">
        {title ? <p className="note-title">{title}</p> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}
