import type { Tone } from "@ponica/shared";
import { cropTone } from "@ponica/shared";

/**
 * Finora's seven identity tone families (docs/design-system.md §4.3).
 * Identity only: a family never carries state, and status is always printed
 * as text next to it.
 */
export type ProductTone = "jade" | "blue" | "amber" | "rose" | "cyan" | "violet" | "slate";

/**
 * Ponica crop/method identity tones → Finora identity families.
 *
 * Jade is the single accent (action, progress, selection, positive), so no
 * crop or method takes the jade tile: leafy crops use the cyan family and
 * everything else maps to the closest neutral-support family. Two legacy
 * tones (sky, slate) share the slate family; identity duplicates are fine
 * because the family is a tint, not a differentiator.
 */
const IDENTITY_FAMILY: Record<Tone, ProductTone> = {
  leaf: "cyan",
  water: "blue",
  sun: "amber",
  clay: "rose",
  sky: "slate",
  plum: "violet",
  slate: "slate",
};

/** Resolve a crop/method tone value to its Finora identity family. */
export function toneFamily(tone: Tone | undefined, isPreset = true): ProductTone {
  return IDENTITY_FAMILY[cropTone(tone, isPreset)];
}

/** `tone-{family}` class for Finora `.icon-tile` / `.chip` / product tiles. */
export function toneClass(tone: Tone | undefined, isPreset = true): string {
  return `tone-${toneFamily(tone, isPreset)}`;
}
