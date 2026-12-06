import type { ReactNode } from "react";
import { cx, type TestIdProps } from "./cx";
import { IconAlertCircle, IconAlertTriangle, IconCheckCircle, IconInfo } from "./icons";

export type NoteTone = "leaf" | "warn" | "danger" | "info" | "inset" | "jade";

/** Legacy Ponica tone names map onto Finora's note variants. */
const TONE_CLASS: Record<NoteTone, string> = {
  leaf: "note--jade",
  jade: "note--jade",
  warn: "note--warn",
  danger: "note--danger",
  info: "note--info",
  inset: "note--inset",
};

const TONE_ICON: Record<NoteTone, ReactNode> = {
  leaf: <IconCheckCircle size={18} />,
  jade: <IconCheckCircle size={18} />,
  warn: <IconAlertTriangle size={18} />,
  danger: <IconAlertCircle size={18} />,
  info: <IconInfo size={18} />,
  inset: <IconInfo size={18} />,
};

export interface NoteProps extends TestIdProps {
  tone?: NoteTone;
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Finora notice: `.note` + variant `.note-icon + .note-body (.note-title/.note-text)`. */
export function Note({ tone = "inset", title, children, className, ...rest }: NoteProps) {
  return (
    <div
      className={cx("note", TONE_CLASS[tone], className)}
      data-testid={rest["data-testid"]}
      role={tone === "danger" ? "alert" : undefined}
    >
      <span className="note-icon" aria-hidden="true">
        {TONE_ICON[tone]}
      </span>
      <div className="note-body">
        {title ? <p className="note-title">{title}</p> : null}
        <div className="note-text">{children}</div>
      </div>
    </div>
  );
}
