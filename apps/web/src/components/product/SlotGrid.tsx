import type { CropRef } from "@ponica/shared";
import { cropTone } from "@ponica/shared";
import { useTranslation } from "@/lib/i18n";
import { cx, type TestIdProps } from "../ui/cx";
import { IconPlus } from "../ui/icons";
import { CropGlyph } from "./CropIcon";

export interface SlotGridBatch {
  id: string;
  crop: CropRef;
  slotsUsed: number;
}

export interface SlotGridProps extends TestIdProps {
  totalSlots: number;
  batches: SlotGridBatch[];
  size?: "sm" | "md";
  interactive?: boolean;
  onEmptySlot?(): void;
  label?: string;
  className?: string;
}

/**
 * A system's net-pot holes. Occupied holes render the crop glyph on a leaf tint,
 * empty holes are dashed; interactive grids make empty holes 44 px buttons.
 */
export function SlotGrid({
  totalSlots,
  batches,
  size = "md",
  interactive = false,
  onEmptySlot,
  label,
  className,
  ...rest
}: SlotGridProps) {
  const { t } = useTranslation();
  const occupied: CropRef[] = [];
  for (const batch of batches) {
    const count = Math.max(0, batch.slotsUsed);
    for (let index = 0; index < count; index += 1) occupied.push(batch.crop);
  }
  const total = Math.max(totalSlots, occupied.length, 0);
  const holes = Array.from({ length: total }, (_, index) => occupied[index] ?? null);

  return (
    <div
      className={cx("slot-grid", size === "sm" && "slot-grid--sm", className)}
      role="group"
      aria-label={label ?? t("a11y.slotGrid")}
      data-testid={rest["data-testid"] ?? "slot-grid"}
    >
      {holes.map((crop, index) => {
        if (crop) {
          return (
            <span
              key={`occupied-${index}`}
              className={cx(
                "slot",
                "slot--occupied",
                `tone-${cropTone(crop.tone, crop.isPreset)}`,
                size === "sm" && "slot--sm",
              )}
              aria-hidden="true"
            >
              <CropGlyph crop={crop} size={size === "sm" ? 14 : 20} />
            </span>
          );
        }
        if (interactive && onEmptySlot) {
          return (
            <button
              key={`empty-${index}`}
              type="button"
              className={cx("slot", "slot--empty", "is-interactive", size === "sm" && "slot--sm")}
              onClick={onEmptySlot}
              aria-label={`${t("a11y.emptySlot")} ${index + 1}`}
            >
              <IconPlus size={size === "sm" ? 12 : 16} />
            </button>
          );
        }
        return (
          <span
            key={`empty-${index}`}
            className={cx("slot", "slot--empty", size === "sm" && "slot--sm")}
            aria-hidden="true"
          />
        );
      })}
    </div>
  );
}
