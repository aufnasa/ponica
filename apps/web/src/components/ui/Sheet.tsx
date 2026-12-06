import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { hapticImpact } from "@/lib/haptics";
import { useTranslation } from "@/lib/i18n";
import {
  clamp,
  prefersReducedMotion,
  projectMomentum,
  pushSample,
  spring,
  SPRING,
  velocityOver,
  type MotionSample,
  type SpringHandle,
} from "@/lib/motion";
import { IconButton } from "./IconButton";
import { cx } from "./cx";
import { IconClose } from "./icons";
import "./sheet.css";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Same breakpoint as the CSS shell: < 56rem = mobile bottom sheet (+ drag). */
const MOBILE_MEDIA = "(max-width: 55.99rem)";

/** A drag farther than this fraction of the panel height dismisses. */
const DISMISS_FRACTION = 0.3;
/** ...or when momentum projection says the fling would come to rest past this point. */
const PROJECTED_DISMISS_FRACTION = 0.5;
/** px/s: a flick faster than this dismisses even below the distance threshold. */
const DISMISS_VELOCITY = 500;
const RUBBER_BAND = 0.2;
const VELOCITY_WINDOW_MS = 100;
/** A short, fast gesture can coalesce into one pointermove — treat it as a flick. */
const SHORT_FLICK_MS = 140;
const SHORT_FLICK_PX = 24;
const KB_MIN_OVERLAP_PX = 30;
const KB_UPDATE_THRESHOLD_PX = 30;
const DIALOG_SCALE_FROM = 0.98;

const INTERACTIVE_SELECTOR =
  "button, a, input, textarea, select, [role='button'], [role='link'], [data-no-drag]";

function monotonicNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

interface DragState {
  active: boolean;
  pointerId: number;
  startedAt: number;
  startClientY: number;
  startTranslate: number;
  currentY: number;
  height: number;
  /** Pointer positions over the last ~100ms, in px/s at release. */
  samples: MotionSample[];
  raf: number;
  /** An exit spring is running; a regrab cancels it before it completes. */
  dismissing: boolean;
  /** One haptic per drag, the first time the gesture reads as a dismissal. */
  thresholdHaptic: boolean;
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
    thresholdHaptic: false,
  };
}

/** Everything the springs are driving; read at gesture start for a clean interruption. */
interface Presentation {
  y: number;
  height: number;
  scale: number;
  opacity: number;
  dialog: boolean;
}

function createPresentation(): Presentation {
  return { y: 0, height: 1, scale: 1, opacity: 1, dialog: false };
}

function matchesMedia(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(query).matches;
}

function isMobileSheet(): boolean {
  return matchesMedia(MOBILE_MEDIA);
}

/**
 * Live presentation translateY, so a gesture can interrupt an animation exactly where
 * the eye sees it. Falls back to the last painted value (also the jsdom path, where
 * getComputedStyle returns the raw function string rather than a matrix).
 */
function readTranslateY(element: HTMLElement, fallback: number): number {
  const transform = window.getComputedStyle(element).transform;
  if (!transform || transform === "none") return fallback;
  const match = /^(matrix|matrix3d)\(([^)]+)\)$/.exec(transform);
  if (!match?.[2]) return fallback;
  const values = match[2].split(",").map(Number);
  const value = values[match[1] === "matrix3d" ? 13 : 5] ?? Number.NaN;
  return Number.isFinite(value) ? value : fallback;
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
 * The interaction layer is spring-driven and interruptible: the panel enters from
 * translateY(100%) (or scale 0.98 → 1 as a centred dialog), can be dragged down from
 * the grabber/head (Pointer Events, 1:1 rAF writes, rubber-banded upwards), and on
 * release either snaps back or throws out. The dismiss decision projects momentum, so
 * a fast flick dismisses before it travels the distance threshold. Grabbing the sheet
 * while it is closing cancels the exit spring at its live value and hands control back
 * to the finger — `onClose` only fires when the exit actually completes.
 *
 * Focus trap, Escape, backdrop press, focus restore, scroll lock, keyboard inset and
 * the public API are unchanged.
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
  const presentationRef = useRef<Presentation>(createPresentation());
  const panelSpringRef = useRef<SpringHandle | null>(null);

  const stopMotion = () => {
    panelSpringRef.current?.stop();
    panelSpringRef.current = null;
  };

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

  /* ---- presentation paint helpers (only native transform/opacity are written) ---- */

  const paintMobile = (y: number) => {
    const panel = panelRef.current;
    if (!panel) return;
    const presentation = presentationRef.current;
    presentation.y = y;
    panel.style.transform = `translate3d(0, ${y}px, 0)`;
    // The scrim is linked to the panel's spring progress, so the two can never drift:
    // one source of truth for enter, drag, snap-back and exit.
    const scrim = scrimRef.current;
    if (scrim) {
      scrim.style.opacity = String(clamp(1 - y / presentation.height, 0, 1));
    }
  };

  const paintDialog = (progress: number) => {
    const panel = panelRef.current;
    if (!panel) return;
    const presentation = presentationRef.current;
    presentation.scale = DIALOG_SCALE_FROM + (1 - DIALOG_SCALE_FROM) * progress;
    presentation.opacity = progress;
    panel.style.transform = `scale(${presentation.scale})`;
    panel.style.opacity = String(progress);
  };

  const resetPresentation = () => {
    const panel = panelRef.current;
    if (panel) {
      panel.style.transform = "";
      panel.style.opacity = "";
      panel.classList.remove("is-dragging");
    }
    const scrim = scrimRef.current;
    if (scrim) {
      scrim.style.transform = "";
      scrim.style.opacity = "";
    }
    const dialog = presentationRef.current.dialog;
    presentationRef.current = createPresentation();
    presentationRef.current.dialog = dialog;
  };

  /* ---- entrance: spring in from the live edge (CSS handles reduced motion) ---- */
  useLayoutEffect(() => {
    if (!open) return;
    // A fresh open always starts from rest (the instance survives close).
    dragRef.current = createDragState();
    stopMotion();
    presentationRef.current = createPresentation();
    if (prefersReducedMotion()) return;

    const panel = panelRef.current;
    if (!panel) return;
    const height = panel.offsetHeight;
    // No layout yet (SSR/jsdom): nothing to animate, appear at rest.
    if (height <= 0) return;
    presentationRef.current.height = height;
    presentationRef.current.dialog = !isMobileSheet();

    if (presentationRef.current.dialog) {
      paintDialog(0);
      panelSpringRef.current = spring({
        from: 0,
        to: 1,
        config: SPRING.sheet,
        onUpdate: paintDialog,
        onComplete: () => {
          panelSpringRef.current = null;
          resetPresentation();
        },
      });
      return stopMotion;
    }

    paintMobile(height);
    panelSpringRef.current = spring({
      from: height,
      to: 0,
      config: SPRING.sheet,
      onUpdate: paintMobile,
      onComplete: () => {
        panelSpringRef.current = null;
        resetPresentation();
      },
    });
    return stopMotion;
  }, [open]);

  /* ---- gesture + spring cleanup on unmount ---- */
  useEffect(
    () => () => {
      stopMotion();
      const drag = dragRef.current;
      if (drag.raf) window.cancelAnimationFrame(drag.raf);
      drag.active = false;
      drag.dismissing = false;
    },
    [],
  );

  const paintDragFrame = () => {
    const drag = dragRef.current;
    drag.raf = 0;
    if (!drag.active) return;
    presentationRef.current.y = drag.currentY;
    presentationRef.current.height = drag.height;
    paintMobile(drag.currentY);
  };

  /** Settle back to the resting position from the live value + release velocity. */
  const snapBack = (velocity: number) => {
    const drag = dragRef.current;
    const panel = panelRef.current;
    if (!panel) return;
    panel.classList.remove("is-dragging");
    presentationRef.current.height = drag.height;
    panelSpringRef.current = spring({
      from: drag.currentY,
      to: 0,
      velocity,
      config: SPRING.sheet,
      onUpdate: paintMobile,
      onComplete: () => {
        panelSpringRef.current = null;
        presentationRef.current.y = 0;
        resetPresentation();
      },
    });
  };

  /**
   * Throw the sheet out, from the live value and at the finger's velocity. `onClose` is
   * only called when the exit spring completes; a regrab stops it first and keeps the
   * sheet open.
   */
  const dismissByDrag = (velocity: number) => {
    const drag = dragRef.current;
    if (drag.dismissing) return;
    drag.dismissing = true;
    const panel = panelRef.current;
    if (!panel) {
      onCloseRef.current();
      return;
    }
    panel.classList.remove("is-dragging");
    presentationRef.current.height = drag.height;
    panelSpringRef.current = spring({
      from: drag.currentY,
      to: drag.height,
      velocity,
      config: SPRING.sheet,
      onUpdate: paintMobile,
      onComplete: () => {
        panelSpringRef.current = null;
        onCloseRef.current();
      },
    });
  };

  const handleDragStart = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!isMobileSheet() || prefersReducedMotion()) return;
    if (isInteractiveTarget(event.target)) return;
    const panel = panelRef.current;
    if (!panel) return;

    // Interruptible: cancel any entrance / snap-back / exit spring from its live value,
    // then let the finger take over. A closing sheet can be caught and dragged again.
    stopMotion();
    const liveY = readTranslateY(panel, presentationRef.current.y);
    const height = panel.offsetHeight || presentationRef.current.height || 1;
    presentationRef.current.y = liveY;
    presentationRef.current.height = height;
    panel.classList.add("is-dragging");
    paintMobile(liveY);

    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startedAt: monotonicNow(),
      startClientY: event.clientY,
      startTranslate: liveY,
      currentY: liveY,
      height,
      samples: [{ time: monotonicNow(), value: event.clientY }],
      raf: 0,
      dismissing: false,
      thresholdHaptic: false,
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
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    const delta = event.clientY - drag.startClientY;
    let next = drag.startTranslate + delta;
    if (next < 0) next *= RUBBER_BAND;
    drag.currentY = next;
    pushSample(drag.samples, { time: monotonicNow(), value: event.clientY });
    // Haptic causality: one tick the first moment the gesture reads as a dismissal.
    if (!drag.thresholdHaptic && next > drag.height * DISMISS_FRACTION) {
      drag.thresholdHaptic = true;
      hapticImpact();
    }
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

    // Release velocity in px/s over the last ~100ms (the release sample included so
    // coalesced pointermoves still produce a meaningful dt).
    const releasedAt = monotonicNow();
    pushSample(drag.samples, { time: releasedAt, value: event.clientY });
    const velocity = velocityOver(drag.samples, VELOCITY_WINDOW_MS);
    const travel = event.clientY - drag.startClientY;
    const shortFlick = releasedAt - drag.startedAt <= SHORT_FLICK_MS && travel > SHORT_FLICK_PX;
    const projected = drag.currentY + projectMomentum(velocity);

    const dismiss =
      drag.currentY > drag.height * DISMISS_FRACTION ||
      projected > drag.height * PROJECTED_DISMISS_FRACTION ||
      velocity > DISMISS_VELOCITY ||
      shortFlick;
    if (dismiss) {
      if (!drag.thresholdHaptic) {
        drag.thresholdHaptic = true;
        hapticImpact();
      }
      dismissByDrag(velocity);
      return;
    }
    snapBack(velocity);
  };

  const handleDragCancel = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    drag.active = false;
    if (drag.raf) {
      window.cancelAnimationFrame(drag.raf);
      drag.raf = 0;
    }
    snapBack(0);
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
