import {
  useEffect,
  useId,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/lib/i18n";
import { IconButton } from "./IconButton";
import { cx } from "./cx";
import { IconClose } from "./icons";
import "./sheet.css";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Same breakpoint as the CSS shell: < 56rem = mobile bottom sheet (+ drag). */
const MOBILE_MEDIA = "(max-width: 55.99rem)";
const REDUCED_MOTION_MEDIA = "(prefers-reduced-motion: reduce)";

const DISMISS_FRACTION = 0.3;
/** px per ms: a flick faster than this dismisses even below the distance threshold. */
const DISMISS_VELOCITY = 0.5;
const RUBBER_BAND = 0.2;
const SNAP_BACK_MS = 260;
const DISMISS_MS = 200;
const SHEET_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const VELOCITY_WINDOW_MS = 100;
const KB_MIN_OVERLAP_PX = 30;
const KB_UPDATE_THRESHOLD_PX = 30;

const INTERACTIVE_SELECTOR =
  "button, a, input, textarea, select, [role='button'], [role='link'], [data-no-drag]";

function monotonicNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

interface DragSample {
  time: number;
  y: number;
}

interface DragState {
  active: boolean;
  pointerId: number;
  startedAt: number;
  startClientY: number;
  startTranslate: number;
  currentY: number;
  height: number;
  samples: DragSample[];
  raf: number;
  dismissing: boolean;
}

function createDragState(): DragState {
  return {
    active: false,
    pointerId: -1,
    startedAt: 0,
    startClientY: 0,
    startTranslate: 0,
    currentY: 0,
    height: 1,
    samples: [],
    raf: 0,
    dismissing: false,
  };
}

function matchesMedia(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(query).matches;
}

function isMobileSheet(): boolean {
  return matchesMedia(MOBILE_MEDIA);
}

function prefersReducedMotion(): boolean {
  return matchesMedia(REDUCED_MOTION_MEDIA);
}

/** Live presentation transform (matrix), so a gesture can interrupt an animation. */
function readTranslateY(element: HTMLElement): number {
  const computed = window.getComputedStyle(element).transform;
  if (!computed || computed === "none") return 0;
  try {
    return new DOMMatrixReadOnly(computed).m42;
  } catch {
    return 0;
  }
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(INTERACTIVE_SELECTOR) !== null;
}

export interface SheetProps {
  open: boolean;
  onClose(): void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: "md" | "lg";
  className?: string;
  "data-testid"?: string;
}

/**
 * Mobile bottom sheet / desktop centred dialog.
 *
 * Native interaction layer: the panel slides up from the bottom on mobile, can be
 * dragged down from the grabber/head (Pointer Events, 1:1 rAF writes, rubber-banded
 * upwards), dismisses past 30% of its height or on a fast downward flick, and snaps
 * back otherwise. Focus trap, Escape, backdrop click, focus restore, scroll lock,
 * keyboard inset and the public API are unchanged.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  className,
  ...rest
}: SheetProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const dragRef = useRef<DragState>(createDragState());
  const animationTimerRef = useRef(0);
  const transitionHandlerRef = useRef<((event: TransitionEvent) => void) | null>(null);

  /* ---- focus trap, Escape, body scroll lock, focus restore (unchanged API) ---- */
  useEffect(() => {
    if (!open) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelectorAll<HTMLElement>(FOCUSABLE);
      const target = focusable.length > 0 ? focusable[0] : panel;
      target?.focus();
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.offsetParent !== null || element === document.activeElement,
      );
      if (focusables.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown, true);
      document.body.style.overflow = previousOverflow;
      restoreRef.current?.focus();
    };
  }, [open]);

  /* ---- keyboard inset: lift the panel above the iOS software keyboard ---- */
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const viewport = window.visualViewport;
    if (!viewport) return;

    let raf = 0;
    let appliedOverlap = 0;

    const apply = () => {
      raf = 0;
      const overlap = Math.max(
        0,
        Math.round(window.innerHeight - viewport.height - viewport.offsetTop),
      );
      const next = overlap >= KB_MIN_OVERLAP_PX ? overlap : 0;
      const easingToZero = next === 0 && appliedOverlap !== 0;
      if (!easingToZero && Math.abs(next - appliedOverlap) < KB_UPDATE_THRESHOLD_PX) return;
      appliedOverlap = next;
      document.documentElement.style.setProperty("--sheet-kb", `${next}px`);
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(apply);
    };

    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    schedule();

    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      document.documentElement.style.removeProperty("--sheet-kb");
    };
  }, [open]);

  /* ---- reset stale gesture state on every open (instance survives close) ---- */
  useEffect(() => {
    if (!open) return;
    dragRef.current = createDragState();
    animationTimerRef.current = 0;
    transitionHandlerRef.current = null;
  }, [open]);

  /* ---- animation/gesture cleanup on unmount ---- */
  useEffect(
    () => () => {
      if (animationTimerRef.current) {
        window.clearTimeout(animationTimerRef.current);
        animationTimerRef.current = 0;
      }
      const panel = panelRef.current;
      const handler = transitionHandlerRef.current;
      if (panel && handler) panel.removeEventListener("transitionend", handler);
      transitionHandlerRef.current = null;
      const drag = dragRef.current;
      if (drag.raf) window.cancelAnimationFrame(drag.raf);
      drag.active = false;
      drag.dismissing = false;
    },
    [],
  );

  const cancelPendingAnimation = () => {
    if (animationTimerRef.current) {
      window.clearTimeout(animationTimerRef.current);
      animationTimerRef.current = 0;
    }
    const panel = panelRef.current;
    const handler = transitionHandlerRef.current;
    if (panel && handler) panel.removeEventListener("transitionend", handler);
    transitionHandlerRef.current = null;
  };

  const resetPresentation = () => {
    const panel = panelRef.current;
    const scrim = scrimRef.current;
    if (panel) {
      panel.style.transition = "";
      panel.style.transform = "";
      // Keep the entrance animation disabled: clearing it to "" would re-attach the
      // stylesheet animation and visibly replay the slide-up after every drag.
      panel.style.animation = "none";
      panel.classList.remove("is-dragging");
    }
    if (scrim) {
      scrim.style.transition = "";
      scrim.style.opacity = "";
      scrim.style.animation = "none";
    }
  };

  const paintDragFrame = () => {
    const drag = dragRef.current;
    drag.raf = 0;
    if (!drag.active) return;
    const panel = panelRef.current;
    if (!panel) return;
    panel.style.transform = `translate3d(0, ${drag.currentY}px, 0)`;
    // Only the scrim fades — the panel is a sibling, never a child of the fading layer.
    const scrim = scrimRef.current;
    if (scrim) {
      const progress =
        drag.height > 0 ? Math.max(0, Math.min(1, drag.currentY / drag.height)) : 0;
      scrim.style.opacity = String(1 - progress * 0.85);
    }
  };

  const snapBack = () => {
    const drag = dragRef.current;
    const panel = panelRef.current;
    const scrim = scrimRef.current;
    if (!panel) return;
    panel.classList.remove("is-dragging");
    panel.style.transition = `transform ${SNAP_BACK_MS}ms ${SHEET_EASE}`;
    panel.style.transform = "translate3d(0, 0, 0)";
    if (scrim) {
      scrim.style.transition = `opacity ${SNAP_BACK_MS}ms ${SHEET_EASE}`;
      scrim.style.opacity = "1";
    }
    drag.currentY = 0;

    const finalize = () => {
      cancelPendingAnimation();
      resetPresentation();
    };
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target !== panel || event.propertyName !== "transform") return;
      finalize();
    };
    cancelPendingAnimation();
    transitionHandlerRef.current = onTransitionEnd;
    panel.addEventListener("transitionend", onTransitionEnd);
    animationTimerRef.current = window.setTimeout(finalize, SNAP_BACK_MS + 80);
  };

  const dismissByDrag = () => {
    const drag = dragRef.current;
    if (drag.dismissing) return;
    drag.dismissing = true;
    const panel = panelRef.current;
    const scrim = scrimRef.current;
    panel?.classList.remove("is-dragging");

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      cancelPendingAnimation();
      onCloseRef.current();
    };

    if (!panel) {
      finish();
      return;
    }
    panel.style.transition = `transform ${DISMISS_MS}ms ${SHEET_EASE}`;
    panel.style.transform = `translate3d(0, ${drag.height}px, 0)`;
    if (scrim) {
      scrim.style.transition = `opacity ${DISMISS_MS}ms ${SHEET_EASE}`;
      scrim.style.opacity = "0";
    }
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target !== panel || event.propertyName !== "transform") return;
      finish();
    };
    cancelPendingAnimation();
    transitionHandlerRef.current = onTransitionEnd;
    panel.addEventListener("transitionend", onTransitionEnd);
    animationTimerRef.current = window.setTimeout(finish, DISMISS_MS + 80);
  };

  const handleDragStart = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!isMobileSheet() || prefersReducedMotion()) return;
    if (isInteractiveTarget(event.target)) return;
    const panel = panelRef.current;
    if (!panel || dragRef.current.dismissing) return;

    // Interruptible: read the current presentation transform before cancelling any
    // entrance/snap-back animation so the drag starts exactly where the eye sees it.
    const liveTranslate = readTranslateY(panel);
    const scrim = scrimRef.current;
    const liveScrimOpacity = scrim
      ? Number.parseFloat(window.getComputedStyle(scrim).opacity)
      : Number.NaN;

    cancelPendingAnimation();
    panel.style.animation = "none";
    panel.style.transition = "none";
    panel.style.transform = `translate3d(0, ${liveTranslate}px, 0)`;
    if (scrim) {
      scrim.style.animation = "none";
      scrim.style.transition = "none";
      if (Number.isFinite(liveScrimOpacity)) {
        scrim.style.opacity = String(liveScrimOpacity);
      }
    }
    panel.classList.add("is-dragging");

    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startedAt: monotonicNow(),
      startClientY: event.clientY,
      startTranslate: liveTranslate,
      currentY: liveTranslate,
      height: panel.offsetHeight || 1,
      samples: [{ time: monotonicNow(), y: event.clientY }],
      raf: 0,
      dismissing: false,
    };
    try {
      panel.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is best-effort (e.g. synthetic events) */
    }
    event.preventDefault();
  };

  const handleDragMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.dismissing || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    const delta = event.clientY - drag.startClientY;
    let next = drag.startTranslate + delta;
    if (next < 0) next *= RUBBER_BAND;
    drag.currentY = next;
    drag.samples.push({ time: monotonicNow(), y: event.clientY });
    if (drag.samples.length > 8) drag.samples.shift();
    if (!drag.raf) drag.raf = window.requestAnimationFrame(paintDragFrame);
  };

  const handleDragEnd = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    drag.active = false;
    if (drag.raf) {
      window.cancelAnimationFrame(drag.raf);
      drag.raf = 0;
    }
    const panel = panelRef.current;
    try {
      panel?.releasePointerCapture(event.pointerId);
    } catch {
      /* capture may already be gone */
    }

    // Velocity over the last ~100 ms of the gesture (including the release sample, so
    // coalesced pointermoves still produce a meaningful dt).
    const releasedAt = monotonicNow();
    drag.samples.push({ time: releasedAt, y: event.clientY });
    const cutoff = releasedAt - VELOCITY_WINDOW_MS;
    const recent = drag.samples.filter((sample) => sample.time >= cutoff);
    let velocity = 0;
    if (recent.length >= 2) {
      const first = recent[0];
      const last = recent[recent.length - 1];
      if (first && last) {
        const dt = last.time - first.time;
        if (dt > 0) velocity = (last.y - first.y) / dt;
      }
    }
    // Short downward gesture: treat as a flick even if the browser coalesced the moves
    // into a single pointermove (velocity window then has no usable dt).
    const gestureMs = releasedAt - drag.startedAt;
    const travel = event.clientY - drag.startClientY;
    const shortFlick = gestureMs <= 140 && travel > 24;

    const pastDistance = drag.currentY > drag.height * DISMISS_FRACTION;
    const pastVelocity = velocity > DISMISS_VELOCITY || shortFlick;
    if (pastDistance || pastVelocity) {
      dismissByDrag();
      return;
    }
    snapBack();
  };

  const handleDragCancel = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    drag.active = false;
    if (drag.raf) {
      window.cancelAnimationFrame(drag.raf);
      drag.raf = 0;
    }
    snapBack();
  };

  if (!open) return null;

  return createPortal(
    <div
      ref={backdropRef}
      className="sheet-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {/* Fading layer only: the panel is a sibling so dragging never fades it. */}
      <div ref={scrimRef} className="sheet-scrim" aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cx(
          "sheet",
          size === "lg" && "sheet--lg",
          footer !== undefined && "has-footer",
          className,
        )}
        data-testid={rest["data-testid"]}
        onPointerMove={handleDragMove}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragCancel}
      >
        <div
          className="sheet-grabber"
          aria-hidden="true"
          onPointerDown={handleDragStart}
        >
          <span className="sheet-grabber-bar" />
        </div>
        <div className="sheet-head" onPointerDown={handleDragStart}>
          <div className="sheet-head-text">
            <h2 className="sheet-title" id={titleId}>
              {title}
            </h2>
            {description ? (
              <p className="sheet-desc" id={descriptionId}>
                {description}
              </p>
            ) : null}
          </div>
          <IconButton
            label={t("a11y.close")}
            icon={<IconClose />}
            className="sheet-close"
            onClick={onClose}
          />
        </div>
        <div className="sheet-body">{children}</div>
        {footer ? <div className="sheet-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
