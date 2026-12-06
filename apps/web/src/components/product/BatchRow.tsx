import type { BatchView } from "@ponica/shared";
import { cropName, daysUntil } from "@ponica/shared";
import { useLocale, useTranslation } from "@/lib/i18n";
import { formatDate, formatDays, formatRelativeDay, useNow } from "@/lib/format";
import { AppLink } from "../ui/TextLink";
import { cx, type TestIdProps } from "../ui/cx";
import { IconChevronRight } from "../ui/icons";
import { CropIcon } from "./CropIcon";
import { MethodChip } from "./MethodChip";
import "./product.css";

export interface BatchRowProps extends TestIdProps {
  batch: BatchView;
  showSystem?: boolean;
  className?: string;
}

/**
 * A batch in any ledger: Finora `.row` — crop identity tile, title + method/slot
 * meta, days-to-harvest figure, chevron.
 */
export function BatchRow({ batch, showSystem = false, className, ...rest }: BatchRowProps) {
  const locale = useLocale();
  const { t } = useTranslation();
  const now = useNow(60_000);
  const isActive = batch.status === "active";
  const days = Math.max(0, daysUntil(batch.expectedHarvestAt, now));

  return (
    <AppLink
      to={`/batch/${batch.id}`}
      className={cx("row", "batch-row", className)}
      data-testid={rest["data-testid"]}
    >
      <CropIcon crop={batch.crop} />
      <span className="row-text">
        <span className="row-title">{cropName(batch.crop, locale)}</span>
        <span className="row-sub">
          <MethodChip method={batch.system.method} />
          <span className="batch-row-slot num">
            {t("units.slots", { used: batch.slotsUsed, total: batch.system.totalSlots })}
          </span>
          <span className="batch-row-stage">{t(`stages.${batch.stage}`)}</span>
          {showSystem ? <span className="batch-row-system">{batch.system.name}</span> : null}
        </span>
      </span>
      <span className="row-figure">
        <span className="row-value">{isActive ? formatDays(days, locale) : t("status.done")}</span>
        <span className="row-note">
          {isActive
            ? formatRelativeDay(batch.expectedHarvestAt, locale, now)
            : formatDate(batch.expectedHarvestAt, locale)}
        </span>
      </span>
      <IconChevronRight className="row-chevron" aria-hidden="true" />
    </AppLink>
  );
}
