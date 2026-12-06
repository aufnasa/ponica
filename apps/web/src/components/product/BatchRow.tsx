import type { BatchView } from "@ponica/shared";
import { cropName, daysUntil } from "@ponica/shared";
import { useLocale, useTranslation } from "@/lib/i18n";
import { formatDate, formatDays, formatRelativeDay, useNow } from "@/lib/format";
import { AppLink } from "../ui/TextLink";
import { cx, type TestIdProps } from "../ui/cx";
import { CropIcon } from "./CropIcon";
import { MethodChip } from "./MethodChip";

export interface BatchRowProps extends TestIdProps {
  batch: BatchView;
  showSystem?: boolean;
  className?: string;
}

/** Compact ledger row: crop + method + slots + stage, one figure (days to harvest). */
export function BatchRow({ batch, showSystem = false, className, ...rest }: BatchRowProps) {
  const locale = useLocale();
  const { t } = useTranslation();
  const now = useNow(60_000);
  const isActive = batch.status === "active";
  const days = Math.max(0, daysUntil(batch.expectedHarvestAt, now));

  return (
    <AppLink
      to={`/batch/${batch.id}`}
      className={cx("batch-row", className)}
      data-testid={rest["data-testid"]}
    >
      <CropIcon crop={batch.crop} />
      <span className="batch-row-main">
        <span className="batch-row-title">
          <span className="batch-row-crop">{cropName(batch.crop, locale)}</span>
        </span>
        <span className="batch-row-meta">
          <MethodChip method={batch.system.method} />
          <span>{`${batch.slotsUsed}/${batch.system.totalSlots}`}</span>
          <span>{t(`stages.${batch.stage}`)}</span>
          {showSystem ? <span>{batch.system.name}</span> : null}
        </span>
      </span>
      <span className="batch-row-figure">
        <span className="batch-row-value">
          {isActive ? formatDays(days, locale) : t("status.done")}
        </span>
        <span className="batch-row-note">
          {isActive
            ? formatRelativeDay(batch.expectedHarvestAt, locale, now)
            : formatDate(batch.expectedHarvestAt, locale)}
        </span>
      </span>
    </AppLink>
  );
}
