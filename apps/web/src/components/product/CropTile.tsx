import type { Crop } from "@ponica/shared";
import { cropName, totalGrowDays } from "@ponica/shared";
import { useLocale, useTranslation } from "@/lib/i18n";
import { cx, type TestIdProps } from "../ui/cx";
import { CropIcon } from "./CropIcon";

export interface CropTileProps extends TestIdProps {
  crop: Crop;
  selected?: boolean;
  onSelect?(crop: Crop): void;
  meta?: boolean;
  className?: string;
}

/** Preset/custom crop tile for the Tanam and Tambah batch grids. */
export function CropTile({ crop, selected = false, onSelect, meta = true, className, ...rest }: CropTileProps) {
  const locale = useLocale();
  const { t } = useTranslation();
  const content = (
    <>
      <span className="crop-tile-top">
        <CropIcon crop={crop} size={36} />
        <span className="crop-tile-name">{cropName(crop, locale)}</span>
        {!crop.isPreset ? <span className="badge is-neutral">{t("crop.custom")}</span> : null}
      </span>
      {meta ? (
        <span className="crop-tile-meta">
          <span>
            <strong>{t("crop.totalDays", { count: totalGrowDays(crop) })}</strong>
          </span>
          <span>·</span>
          <span>{t("crop.abEvery", { count: crop.abIntervalDays })}</span>
        </span>
      ) : null}
    </>
  );

  if (!onSelect) {
    return (
      <div className={cx("crop-tile", selected && "is-selected", className)} data-testid={rest["data-testid"]}>
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      className={cx("crop-tile", selected && "is-selected", className)}
      aria-pressed={selected}
      onClick={() => onSelect(crop)}
      data-testid={rest["data-testid"]}
    >
      {content}
    </button>
  );
}
