import type { Crop, CropRef } from "@ponica/shared";
import { cx, type TestIdProps } from "../ui/cx";
import { toneClass } from "./tone";
import "./product.css";

type CropGlyphKind = "leafy" | "herb" | "fruit" | "root" | "sprout";

const LEAFY_IDS = new Set(["kangkung", "sawi", "pak-choy", "lettuce", "bayam"]);

function glyphKind(crop: CropRef | Crop): CropGlyphKind {
  if (crop.id === "pudina") return "herb";
  if (LEAFY_IDS.has(crop.id)) return "leafy";
  switch (crop.tone) {
    case "sun":
      return "fruit";
    case "clay":
      return "root";
    case "sky":
    case "plum":
      return "herb";
    case "leaf":
      return "leafy";
    default:
      return "sprout";
  }
}

function GlyphPaths({ kind }: { kind: CropGlyphKind }) {
  switch (kind) {
    case "leafy":
      return (
        <>
          <path d="M12 21v-8" />
          <path d="M12 15C8 15 4.5 12 4.5 6.5 10 6.5 12 10 12 15z" />
          <path d="M12 15c0-4 2.5-7 7-7 0 4.5-3 7-7 7z" />
        </>
      );
    case "herb":
      return (
        <>
          <path d="M12 21v-9" />
          <path d="M12 13c-3 0-5-2-5-5 3 0 5 2 5 5z" />
          <path d="M12 13c3 0 5-2 5-5-3 0-5 2-5 5z" />
          <path d="M12 17c-3 0-5-2-5-5" />
          <path d="M12 17c3 0 5-2 5-5" />
        </>
      );
    case "fruit":
      return (
        <>
          <path d="M12 8v2" />
          <path d="M12 10c-4 0-6 3-6 6s2.5 4 6 4 6-1 6-4-2-6-6-6z" />
          <path d="M12 8c1.5 0 3-1 3.5-3.5C13 4.5 12 6 12 8z" />
        </>
      );
    case "root":
      return (
        <>
          <path d="M8 5.5c1.5 0 3 1 4 3.5 1-2.5 2.5-3.5 4-3.5 1.6 0 3 1.2 3 2.8 0 4-3.5 7.5-7 12.2-3.5-4.7-7-8.2-7-12.2 0-1.6 1.4-2.8 3-2.8z" />
          <path d="M9.5 10.5c1.5.3 2.5 1.2 2.5 2.5" />
        </>
      );
    default:
      return (
        <>
          <path d="M12 21v-7" />
          <path d="M12 14c-1-3.5-3.5-5-6.5-4.5C5.8 12.5 8.5 14 12 14z" />
          <path d="M12 14c1-3.5 3.5-5 6.5-4.5C18.2 12.5 15.5 14 12 14z" />
        </>
      );
  }
}

export interface CropGlyphProps {
  crop: CropRef | Crop;
  size?: number;
}

/** Bare identity glyph for use inside a tinted slot/hole. */
export function CropGlyph({ crop, size = 20 }: CropGlyphProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <GlyphPaths kind={glyphKind(crop)} />
    </svg>
  );
}

export interface CropIconProps extends TestIdProps {
  crop: CropRef | Crop;
  size?: number;
  className?: string;
}

/**
 * Crop identity tile: Finora `.icon-tile` in the crop's identity family. The
 * crop glyph sits inside the tile; the tint is identity, never state.
 */
export function CropIcon({ crop, size, className, ...rest }: CropIconProps) {
  return (
    <span
      className={cx("icon-tile", "crop-icon", toneClass(crop.tone, crop.isPreset), className)}
      style={size ? { width: size, height: size } : undefined}
      data-testid={rest["data-testid"]}
      aria-hidden="true"
    >
      <CropGlyph crop={crop} size={size ? Math.round(size * 0.55) : 22} />
    </span>
  );
}
