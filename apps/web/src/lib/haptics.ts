/**
 * Optional haptics for meaningful moments only (success / error commit).
 *
 * Android Chrome exposes the Vibration API; iOS Safari does not, and desktop has no motor.
 * This is a progressive enhancement: `navigator.vibrate` is absent or may be ignored, and a
 * short pattern is used so it reads as a confirmation, not an alert. Haptics fire on the
 * same tick as the toast so the two feedback channels stay in sync (Apple: causality/harmony).
 */
type HapticPattern = number | number[];

function vibrate(pattern: HapticPattern): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(pattern);
  } catch {
    /* Some browsers throw when the feature is blocked by policy — haptics are optional. */
  }
}

/** Short single tick — action committed. */
export function hapticSuccess(): void {
  vibrate(10);
}

/** Two quick ticks with a gap — something failed or was rejected. */
export function hapticError(): void {
  vibrate([14, 40, 14]);
}
