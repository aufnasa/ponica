import { useEffect, useRef, type RefObject } from "react";
import {
  clamp,
  isHorizontal,
  prefersReducedMotion,
  projectMomentum,
  pushSample,
  rubberband,
  spring,
  SPRING,
  velocityOver,
  type MotionSample,
  type SpringHandle,
} from "@/lib/motion";
import { hapticImpact } from "@/lib/haptics";

/**
 * Interactive edge-swipe back — the iOS-style interactive pop for pushed screens.
 *
 * The gesture is an enhancement on top of the shell's top-bar back control: it only
 * mounts for routes that already resolve a back target (`backTargetFor` in AppShell),
 * only on phones, only with motion allowed, and never while a sheet / photo viewer /
 * dialog is open. Direction is locked after ~10 px so vertical page scrolling always
 * wins; once horizontal, the page tracks the finger 1:1, rubber-bands past 60 % of the
 * width, dims and reveals the destination label. Release commits on distance or
 * velocity (`projectMomentum`), springs the page off-screen with `SPRING.sheet`, then
 * calls the same back navigation the top-bar button uses. Otherwise it springs back
 * from the live presentation value, so a second swipe can interrupt mid-animation.
 *
 * All writes are imperative (inline transform/opacity) inside a pointer gesture — no
 * React state per frame — and every listener/timer/spring is removed on route change
 * or unmount.
 */

const MOBILE_MEDIA = "(max-width: 55.99rem)";
/** How close to the left viewport edge a gesture must start. */
const EDGE_ZONE_PX = 24;
/** Movement before the gesture decides between horizontal (back) and vertical (scroll). */
const INTENT_THRESHOLD_PX = 10;
/** Commit when the projected travel passes this share of the viewport width… */
const COMMIT_RATIO = 0.35;
/** …or the release velocity (px/s) is a rightward flick faster than this. */
const COMMIT_VELOCITY_PX_S = 500;
/** Keep the parked page within a predictable travel distance on wide phones. */
const MAX_TRAVEL_PX = 420;
/** 1:1 tracking stops here (share of the width); past it a soft rubber-band resists. */
const RUBBER_START_RATIO = 0.6;
const MAX_DIM_OPACITY = 0.32;
const REVEAL_RAMP_RATIO = 0.3;
/** Swallow the one click synthesized after a drag so the page underneath never activates. */
const CLICK_GUARD_MS = 500;
/** Reset the parked page if the router navigation is somehow blocked. */
const NAVIGATION_FALLBACK_MS = 700;

const INTERACTIVE_SELECTOR =
  "a, button, input, textarea, select, label, summary, [role='button'], [role='link'], [role='checkbox'], [role='switch'], [role='radio'], [contenteditable='true'], [data-no-edge-swipe]";
const MODAL_SELECTOR = ".sheet-backdrop, .photo-viewer, [role='dialog'], dialog[open]";

interface Gesture {
  pointerId: number;
  startX: number;
  startY: number;
  lockX: number;
  baseX: number;
  x: number;
  locked: boolean;
  hapticFired: boolean;
  samples: MotionSample[];
}

export interface UseEdgeSwipeBackOptions {
  /** True only on pushed routes with a resolved back target. */
  enabled: boolean;
  /** Current pathname; changing it cancels any in-flight gesture and rebinds. */
  routeKey: string;
  /** The keyed `.route-enter` wrapper that is translated by the gesture. */
  targetRef: RefObject<HTMLElement | null>;
  /** The app's single scroll region (`#main.page-wrap`). */
  scrollerRef: RefObject<HTMLElement | null>;
  /** Full-bleed dim layer rendered inside the route wrapper. */
  dimRef: RefObject<HTMLElement | null>;
  /** Left-edge reveal layer showing the back destination. */
  revealRef: RefObject<HTMLElement | null>;
  /** Perform the same navigation as the top-bar back control. */
  onBack(): void;
}

function isMobileViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(MOBILE_MEDIA).matches;
}

function readTranslateX(element: HTMLElement | null): number {
  if (!element) return 0;
  const computed = window.getComputedStyle(element).transform;
  if (!computed || computed === "none") return 0;
  try {
    return new DOMMatrixReadOnly(computed).m41;
  } catch {
    return 0;
  }
}

export function useEdgeSwipeBack(options: UseEdgeSwipeBackOptions): void {
  const { enabled, routeKey } = options;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (!enabled) return;
    const target = optionsRef.current.targetRef.current;
    const scroller = optionsRef.current.scrollerRef.current;
    if (!target || !scroller) return;

    let gesture: Gesture | null = null;
    let springHandle: SpringHandle | null = null;
    let clickGuard: (() => void) | null = null;
    let guardTimer = 0;
    let navigationTimer = 0;

    const dimElement = () => optionsRef.current.dimRef.current;
    const revealElement = () => optionsRef.current.revealRef.current;

    const record = (value: number) => {
      if (gesture) pushSample(gesture.samples, { time: performance.now(), value });
    };

    const paint = (x: number) => {
      const width = window.innerWidth;
      target.style.transform = `translate3d(${x}px, 0, 0)`;
      const dim = dimElement();
      if (dim) dim.style.opacity = String(clamp(x / (width * 0.6), 0, 1) * MAX_DIM_OPACITY);
      const reveal = revealElement();
      if (reveal) reveal.style.opacity = String(clamp(x / (width * REVEAL_RAMP_RATIO), 0, 1));
    };

    const clearClickGuard = () => {
      if (guardTimer !== 0) {
        window.clearTimeout(guardTimer);
        guardTimer = 0;
      }
      clickGuard?.();
      clickGuard = null;
    };

    /** One-shot capture-phase click guard for the synthetic click after a drag. */
    const suppressNextClick = () => {
      clearClickGuard();
      const handler = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        clearClickGuard();
      };
      document.addEventListener("click", handler, true);
      clickGuard = () => document.removeEventListener("click", handler, true);
      guardTimer = window.setTimeout(clearClickGuard, CLICK_GUARD_MS);
    };

    const clearNavigationFallback = () => {
      if (navigationTimer !== 0) {
        window.clearTimeout(navigationTimer);
        navigationTimer = 0;
      }
    };

    const resetVisual = () => {
      springHandle?.stop();
      springHandle = null;
      clearNavigationFallback();
      target.style.transform = "";
      // Keep the enter animation disabled on this mounted wrapper: clearing it would
      // re-attach the keyframes and replay the navigation transition after a cancel.
      target.style.animation = "none";
      target.style.position = "";
      target.style.zIndex = "";
      target.style.userSelect = "";
      target.style.webkitUserSelect = "";
      scroller.style.position = "";
      scroller.style.zIndex = "";
      const dim = dimElement();
      if (dim) dim.style.opacity = "0";
      const reveal = revealElement();
      if (reveal) {
        reveal.style.opacity = "0";
        reveal.style.visibility = "hidden";
      }
    };

    const detachWindowListeners = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
    };

    const springBack = (from: number, velocity: number) => {
      springHandle?.stop();
      springHandle = spring({
        from,
        to: 0,
        velocity,
        config: SPRING.default,
        onUpdate: paint,
        onComplete: () => {
          springHandle = null;
          resetVisual();
        },
      });
    };

    const finishGesture = () => {
      const current = gesture;
      if (!current) return;
      gesture = null;
      detachWindowListeners();
      try {
        target.releasePointerCapture(current.pointerId);
      } catch {
        /* capture may already be gone (pointercancel / synthetic events) */
      }
      if (!current.locked) {
        if (current.baseX > 0) springBack(current.baseX, 0);
        else resetVisual();
        return;
      }

      suppressNextClick();
      const width = window.innerWidth;
      const releaseX = current.x;
      // End the velocity window at the release instant: a held drag has no flick.
      pushSample(current.samples, { time: performance.now(), value: releaseX });
      const velocity = velocityOver(current.samples);
      const projected = releaseX + projectMomentum(velocity);
      const commit = projected > width * COMMIT_RATIO || velocity > COMMIT_VELOCITY_PX_S;

      if (!commit) {
        springBack(releaseX, velocity);
        return;
      }

      if (!current.hapticFired) hapticImpact();
      springHandle?.stop();
      springHandle = spring({
        from: releaseX,
        to: width,
        velocity,
        config: SPRING.sheet,
        onUpdate: paint,
        onComplete: () => {
          springHandle = null;
          optionsRef.current.onBack();
          // If navigation is rejected, restore the page instead of leaving it parked.
          navigationTimer = window.setTimeout(() => {
            navigationTimer = 0;
            resetVisual();
          }, NAVIGATION_FALLBACK_MS);
        },
      });
    };

    const lockGesture = (current: Gesture, lockX: number) => {
      current.locked = true;
      current.lockX = lockX;
      target.style.animation = "none";
      target.style.position = "relative";
      target.style.zIndex = "1";
      target.style.userSelect = "none";
      target.style.webkitUserSelect = "none";
      scroller.style.position = "relative";
      scroller.style.zIndex = "1";
      const reveal = revealElement();
      if (reveal) reveal.style.visibility = "visible";
      try {
        target.setPointerCapture(current.pointerId);
      } catch {
        /* synthetic pointer events cannot be captured — the window listeners cover it */
      }
      paint(current.baseX);
      record(current.baseX);
      try {
        document.getSelection()?.removeAllRanges();
      } catch {
        /* selection API unavailable — the gesture class already blocks selection */
      }
    };

    function onPointerDown(event: PointerEvent) {
      if (gesture) return;
      if (!event.isPrimary) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (event.clientX > EDGE_ZONE_PX) return;
      if (!isMobileViewport() || prefersReducedMotion()) return;
      if (document.querySelector(MODAL_SELECTOR)) return;
      const eventTarget = event.target;
      if (!(eventTarget instanceof Element)) return;
      if (eventTarget.closest(INTERACTIVE_SELECTOR)) return;
      if (eventTarget.closest(".topbar, .tabbar, .sheet, .photo-viewer")) return;

      // A second swipe can take over a running snap-back from its live value.
      clearNavigationFallback();
      springHandle?.stop();
      springHandle = null;
      const baseX = Math.max(0, readTranslateX(target));
      gesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lockX: event.clientX,
        baseX,
        x: baseX,
        locked: false,
        hapticFired: false,
        samples: [],
      };
      record(baseX);
      window.addEventListener("pointermove", onPointerMove, { passive: false });
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
    }

    function onPointerMove(event: PointerEvent) {
      const current = gesture;
      if (!current || event.pointerId !== current.pointerId) return;
      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;
      if (!current.locked) {
        if (Math.abs(dx) < INTENT_THRESHOLD_PX && Math.abs(dy) < INTENT_THRESHOLD_PX) return;
        if (dx <= 0 || !isHorizontal(dx, dy, INTENT_THRESHOLD_PX)) {
          // Vertical or leftward intent: hand the gesture back to native scrolling.
          // A gesture that interrupted a snap-back continues it from the live value.
          const resumeFrom = current.baseX;
          gesture = null;
          detachWindowListeners();
          if (resumeFrom > 0) springBack(resumeFrom, 0);
          else resetVisual();
          return;
        }
        lockGesture(current, event.clientX);
        return;
      }
      event.preventDefault();
      const width = window.innerWidth;
      const softLimit = width * RUBBER_START_RATIO;
      const maxTravel = Math.min(width, MAX_TRAVEL_PX);
      let x = current.baseX + (event.clientX - current.lockX);
      if (x < 0) x = 0;
      if (x > softLimit) x = softLimit + rubberband(x - softLimit, Math.max(maxTravel - softLimit, 1));
      x = clamp(x, 0, maxTravel);
      current.x = x;
      record(x);
      paint(x);
      if (!current.hapticFired && x >= width * COMMIT_RATIO) {
        current.hapticFired = true;
        hapticImpact();
      }
    }

    function onPointerUp(event: PointerEvent) {
      const current = gesture;
      if (!current || event.pointerId !== current.pointerId) return;
      finishGesture();
    }

    function onPointerCancel(event: PointerEvent) {
      const current = gesture;
      if (!current || event.pointerId !== current.pointerId) return;
      gesture = null;
      detachWindowListeners();
      try {
        target?.releasePointerCapture(current.pointerId);
      } catch {
        /* already released */
      }
      if (current.locked) springBack(current.x, 0);
      else if (current.baseX > 0) springBack(current.baseX, 0);
      else resetVisual();
    }

    document.addEventListener("pointerdown", onPointerDown, { passive: true });

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      detachWindowListeners();
      clearClickGuard();
      if (gesture) {
        gesture = null;
      }
      resetVisual();
    };
    // The gesture handler reads everything else through refs; only these change rebind.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, routeKey]);
}
