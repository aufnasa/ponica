/**
 * Apple-style motion foundation: one spring engine + gesture maths shared by every
 * interactive surface (sheets, the photo viewer, edge-swipe back, controls, toasts).
 *
 * The parameterisation follows "Designing Fluid Interfaces" (WWDC 2018):
 *
 * - `damping` — 1 = critically damped (no overshoot); ~0.8 only for momentum-driven
 *   gestures (a flick, a throw) where a slight overshoot feels physical.
 * - `response` — how quickly the value reaches the target, in seconds. This is not a
 *   duration: a spring settles in its own time and can be retargeted at any frame.
 *
 * Animations are interruptible: read the live presentation value, start the next spring
 * from it and hand it the current velocity. Native properties only (`transform`,
 * `opacity`) are animated by callers; this module just produces the numbers.
 */

export interface SpringConfig {
  damping: number;
  response: number;
}

/** House styles from the motion audit. */
export const SPRING = {
  /** Sheets, drawers, full-screen media: momentum-driven, slight overshoot. */
  sheet: { damping: 0.8, response: 0.3 },
  /** Controls (segmented thumb, switch, highlighted rows): no overshoot. */
  control: { damping: 0.92, response: 0.28 },
  /** Default reposition: gracefully damped. */
  default: { damping: 1, response: 0.35 },
} as const satisfies Record<string, SpringConfig>;

export interface SpringOptions {
  /** Presentation value at the start (read from the live transform). */
  from: number;
  /** Target value. */
  to: number;
  /** Initial velocity in units/second, e.g. the pointer's release velocity. */
  velocity?: number;
  config?: SpringConfig;
  onUpdate(value: number): void;
  onComplete?(): void;
}

export interface SpringHandle {
  /** Stops the animation where it is (used when a new gesture takes over). */
  stop(): void;
  value(): number;
}

const MAX_FRAME_SECONDS = 1 / 30;
const REST_DISTANCE = 0.1;
const REST_VELOCITY = 0.1;

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Animate `from → to` with a damped spring. Safe to call without a DOM (jsdom/SSR):
 * it settles synchronously in that case.
 */
export function spring(options: SpringOptions): SpringHandle {
  const { from, to, velocity = 0, onUpdate, onComplete } = options;
  const config = options.config ?? SPRING.default;

  let current = from;
  let currentVelocity = velocity;
  let frame = 0;
  let stopped = false;
  let last = 0;

  const settle = () => {
    stopped = true;
    current = to;
    onUpdate(to);
    onComplete?.();
  };

  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
    settle();
    return { stop() {}, value: () => current };
  }

  // Spring constants from Apple's damping-ratio/response parameterisation (mass = 1):
  // ω = 2π / response, stiffness = ω², damping coefficient = 2ζω (ζ = config.damping).
  // The coefficient must stay as 2·ζ·ω, not 4π·ζ·ω, or every house spring is ~2π×
  // overdamped; and the integrator must be semi-implicit with small substeps or a
  // slow frame makes the explicit-Euler recurrence diverge.
  const angularFrequency = (2 * Math.PI) / Math.max(config.response, 0.05);
  const stiffness = angularFrequency * angularFrequency;
  const dampingCoefficient = 2 * config.damping * angularFrequency;
  const MAX_SUBSTEP_SECONDS = 1 / 240;
  const MAX_SUBSTEPS = 8;

  const step = (now: number) => {
    if (stopped) return;
    if (last === 0) last = now;
    const dt = Math.min(Math.max((now - last) / 1000, 0), MAX_FRAME_SECONDS);
    last = now;
    if (dt > 0) {
      const substeps = Math.min(
        MAX_SUBSTEPS,
        Math.max(1, Math.ceil(dt / MAX_SUBSTEP_SECONDS)),
      );
      const h = dt / substeps;
      for (let index = 0; index < substeps; index += 1) {
        const acceleration =
          -stiffness * (current - to) - dampingCoefficient * currentVelocity;
        currentVelocity += acceleration * h;
        current += currentVelocity * h;
        if (!Number.isFinite(current) || !Number.isFinite(currentVelocity)) {
          // Numerical guard: settle rather than explode if a huge frame slips through.
          settle();
          return;
        }
      }
    }
    if (Math.abs(current - to) < REST_DISTANCE && Math.abs(currentVelocity) < REST_VELOCITY) {
      settle();
      return;
    }
    onUpdate(current);
    frame = window.requestAnimationFrame(step);
  };

  frame = window.requestAnimationFrame(step);

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      if (frame) window.cancelAnimationFrame(frame);
    },
    value: () => current,
  };
}

/**
 * Momentum projection (Apple's sample code): where would a fling come to rest?
 * `deceleration ≈ 0.998` is the normal scroll feel; `0.99` is snappier.
 */
export function projectMomentum(velocity: number, deceleration = 0.998): number {
  return (velocity / 1000) * (deceleration / (1 - deceleration));
}

/** Soft boundary resistance: the further past the edge, the less the element follows. */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  if (dimension <= 0) return 0;
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

export interface MotionSample {
  time: number;
  value: number;
}

/** Velocity over the most recent `windowMs` of a 1-D sample history, in units/second. */
export function velocityOver(samples: readonly MotionSample[], windowMs = 100): number {
  if (samples.length < 2) return 0;
  const newest = samples[samples.length - 1];
  if (!newest) return 0;
  const cutoff = newest.time - windowMs;
  let first: MotionSample | undefined;
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index];
    if (!sample) continue;
    if (sample.time < cutoff) break;
    first = sample;
  }
  if (!first) return 0;
  const dt = newest.time - first.time;
  if (dt <= 0) return 0;
  return ((newest.value - first.value) / dt) * 1000;
}

/** Push a sample onto a rolling history, keeping it small. */
export function pushSample(
  samples: MotionSample[],
  sample: MotionSample,
  max = 10,
): void {
  samples.push(sample);
  if (samples.length > max) samples.shift();
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** True when a horizontal gesture should win over the vertical scroll. */
export function isHorizontal(dx: number, dy: number, threshold = 10): boolean {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  return absX > threshold && absX > absY * 1.2;
}
