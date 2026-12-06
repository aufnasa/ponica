import { useTranslation } from "@/lib/i18n";
import { cx, type TestIdProps } from "./cx";

export interface SpinnerProps extends TestIdProps {
  label?: string;
  className?: string;
}

export function Spinner({ label, className, ...rest }: SpinnerProps) {
  const { t } = useTranslation();
  const text = label ?? t("a11y.loading");
  return (
    <span
      className={cx("spinner", className)}
      role="status"
      aria-label={text}
      data-testid={rest["data-testid"]}
    >
      <span className="sr-only">{text}</span>
    </span>
  );
}
