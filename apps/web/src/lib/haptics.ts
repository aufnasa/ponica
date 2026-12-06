/**
 * Optional haptics for meaningful moments only (selection, commit, failure). Apple's
 * causality/harmony/utility rules: trigger on the causal event, fire on the same frame as
 * the visual change, and keep it rare enough to stay meaningful.
 *
 * Android Chrome exposes the Vibration API; iOS Safari does not, and desktop has no motor.
 * This is a progressive enhancement: `navigator.vibrate` is absent or may be ignored, and a
 * short pattern is used so it reads as a confirmation, not an alert.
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

/** Light tick — a selection moved (tab, segmented control, switch). */
export function hapticSelection(): void {
  vibrate(6);
}

/** Light impact — a threshold was crossed (sheet dismiss, camera shutter). */
export function hapticImpact(): void {
  vibrate(8);
}
