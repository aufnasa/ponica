import type { ReactNode } from "react";
import { useTranslation } from "@/lib/i18n";
import { isApiError } from "@/lib/api";
import { Button } from "./Button";
import { cx, type TestIdProps } from "./cx";
import { IconRefresh } from "./icons";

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

/** Renders the localized `ApiError` message with a retry action. */
export function ErrorState({ error, onRetry, title, className, ...rest }: ErrorStateProps) {
  const { t } = useTranslation();
  const message = errorMessage(error) ?? t("errors.generic");
  return (
    <div className={cx("error-state", className)} role="alert" data-testid={rest["data-testid"]}>
      <p className="error-state-title">{title ?? t("empty.errorTitle")}</p>
      <p className="error-state-desc">{message}</p>
      {onRetry ? (
        <Button variant="secondary" size="sm" icon={<IconRefresh size={16} />} onClick={onRetry}>
          {t("actions.retry")}
        </Button>
      ) : null}
    </div>
  );
}
