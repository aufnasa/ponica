import { useTranslation } from "@/lib/i18n";
import { cx, type TestIdProps } from "./cx";

export interface SkeletonProps extends TestIdProps {
  lines?: number;
  height?: string;
  className?: string;
}

/**
 * Quiet loading placeholder in the Finora surface language. Keeps the shared
 * `.skeleton` / `.skeleton-line` class names because the QA harness waits for
 * those selectors to disappear before auditing a page.
 */
export function Skeleton({ lines = 3, height = "1rem", className, ...rest }: SkeletonProps) {
  const { t } = useTranslation();
  const widths = ["100%", "94%", "78%", "88%", "64%"];
  return (
    <div
      className={cx("skeleton", className)}
      role="status"
      aria-label={t("a11y.loading")}
      data-testid={rest["data-testid"]}
    >
      {Array.from({ length: Math.max(1, lines) }, (_, index) => (
        <span
          key={index}
          className="skeleton-line"
          style={{ height, width: widths[index % widths.length] }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}
