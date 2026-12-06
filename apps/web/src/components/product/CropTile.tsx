import type { ReactNode } from "react";
import type { Crop } from "@ponica/shared";
import { cropName, totalGrowDays } from "@ponica/shared";
import { useLocale, useTranslation } from "@/lib/i18n";
import { cx, type TestIdProps } from "../ui/cx";
import { CropIcon } from "./CropIcon";
import { IconCheck } from "../ui/icons";
import "./product.css";

export interface CropTileProps extends TestIdProps {
  crop: Crop;
  selected?: boolean;
  onSelect?(crop: Crop): void;
  meta?: boolean;
  /** Optional trailing affordance for action rows (e.g. an edit chevron on Tanam). */
  trailing?: ReactNode;
  /** Accessible name for action rows; omit for plain selection rows. */
  ariaLabel?: string;
  className?: string;
}

/**
 * Crop identity row: glyph column, then one text column with the name and the
 * `.num` meta (total days · AB interval) aligned underneath, then a trailing
 * column (selection check / action affordance). Rendered inside `.crop-list`,
 * the shared hairline card used by the Tanam library and the add-batch picker.
 */
export function CropTile({
  crop,
  selected = false,
  onSelect,
  meta = true,
  trailing,
  ariaLabel,
  className,
  ...rest
}: CropTileProps) {
  const locale = useLocale();
  const { t } = useTranslation();
  const name = cropName(crop, locale);
  const customBadge = !crop.isPreset ? <span className="badge is-neutral">{t("crop.custom")}</span> : null;
  const trailingNode = selected ? (
    <span className="crop-tile-check" aria-hidden="true">
      <IconCheck size={14} />
    </span>
  ) : trailing ? (
    <span className="crop-tile-trailing" aria-hidden="true">
      {trailing}
    </span>
  ) : null;

  const content = (
    <>
      <CropIcon crop={crop} />
      <span className="crop-tile-body">
        <span className="crop-tile-title">
          <span className="crop-tile-name">{name}</span>
          {customBadge}
        </span>
        {meta ? (
          <span className="crop-tile-meta">
            <span className="num">{t("crop.totalDays", { count: totalGrowDays(crop) })}</span>
            <span className="crop-tile-dot" aria-hidden="true" />
            <span>{t("crop.abEvery", { count: crop.abIntervalDays })}</span>
          </span>
        ) : null}
      </span>
      {trailingNode}
    </>
  );

  if (!onSelect) {
    return (
      <div
        className={cx("crop-tile", selected && "is-selected", className)}
        data-testid={rest["data-testid"]}
      >
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      className={cx("crop-tile", "is-interactive", selected && "is-selected", className)}
      aria-pressed={trailing ? undefined : selected}
      aria-label={ariaLabel}
      onClick={() => onSelect(crop)}
      data-testid={rest["data-testid"]}
    >
      {content}
    </button>
  );
}
