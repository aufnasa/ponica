import type { ReactNode } from "react";
import { useTranslation } from "@/lib/i18n";
import { isApiError } from "@/lib/api";
import { Button } from "./Button";
import { cx, type TestIdProps } from "./cx";
import { IconAlertTriangle, IconRefresh } from "./icons";

export interface ErrorStateProps extends TestIdProps {
  error: unknown;
  onRetry?(): void;
  title?: ReactNode;
  className?: string;
}

function errorMessage(error: unknown): string | null {
  if (typeof error === "string") return error;
  if (isApiError(error)) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return null;
}

/**
 * Destructive notice with a retry action. Finora has no dedicated error
 * primitive, so it composes the shared `.note note--danger` anatomy
 * (`.note-icon` + `.note-body`) with the `.error-state` hook for layout.
 */
export function ErrorState({ error, onRetry, title, className, ...rest }: ErrorStateProps) {
  const { t } = useTranslation();
  const message = errorMessage(error) ?? t("errors.generic");
  return (
    <div
      className={cx("note", "note--danger", "error-state", className)}
      role="alert"
      data-testid={rest["data-testid"]}
    >
      <span className="note-icon" aria-hidden="true">
        <IconAlertTriangle size={18} />
      </span>
      <div className="note-body">
        <p className="note-title">{title ?? t("empty.errorTitle")}</p>
        <p className="note-text">{message}</p>
        {onRetry ? (
          <div className="note-action">
            <Button variant="secondary" size="sm" icon={<IconRefresh size={16} />} onClick={onRetry}>
              {t("actions.retry")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
