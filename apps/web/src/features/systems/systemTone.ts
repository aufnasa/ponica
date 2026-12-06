/**
 * Systems identity helpers.
 *
 * Systems have no per-system category tint in the data model, so their identity
 * tint follows the hydroponic method — the one attribute every screen shows next
 * to the system. The family comes from the shared product tone mapping
 * (`toneClass`), so a system's tile always matches the method chip rendered next
 * to it. Identity only, never state (state is always a `.badge` with text).
 */
import { METHOD_PRESETS } from "@ponica/shared";
import type { HydroMethod } from "@ponica/shared";
import { toneClass } from "@/components/product";

/** `tone-{family}` class for a system's method identity tile. */
export function systemToneClass(method: HydroMethod): string {
  return toneClass(METHOD_PRESETS[method].tone);
}

/** 0–100 slot-usage percentage; 0 when a system has no slots. */
export function slotPercent(used: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / total) * 100)));
}
