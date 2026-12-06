import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { hapticImpact } from "@/lib/haptics";
import { useTranslation } from "@/lib/i18n";
import {
  SPRING,
  clamp,
  prefersReducedMotion,
  projectMomentum,
  pushSample,
  rubberband,
  spring,
  velocityOver,
  type MotionSample,
  type SpringConfig,
  type SpringHandle,
} from "@/lib/motion";
import { IconButton } from "./IconButton";
import { IconClose } from "./icons";
import "./photo-viewer.css";

/** Viewport rect of the thumbnail the viewer grows out of (captured on tap). */
export interface PhotoViewerOriginRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PhotoViewerProps {
  open: boolean;
  src: string | null;
  /** Translated description of the photo; also the dialog's accessible name. */
  label: string;
  onClose(): void;
  /**
   * Where the photo should materialise from. Callers capture the tapped
   * thumbnail's `getBoundingClientRect()`. Optional: without it the viewer falls
   * back to a plain scale/fade.
   */
  originRect?: PhotoViewerOriginRect | null;
}

type Phase = "closed" | "opening" | "open" | "closing";

/** The live rendered state. Every value is written straight to `transform`/`opacity`. */
interface Presentation {
  translateX: number;
  translateY: number;
  scale: number;
  opacity: number;
  backdrop: number;
}

interface Geometry {
  /** Centre offset from the fitted rect to the origin rect, in px. */
  originOffsetX: number;
  originOffsetY: number;
  /** Uniform cover scale that maps the fitted rect onto the origin rect. 0 = no origin. */
  originScale: number;
  /** Vertical travel (px) that reads as a dismissal. */
  dismissDistance: number;
}

interface FittedImageRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface DragState {
  active: boolean;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startTranslateX: number;
  startTranslateY: number;
  startBackdrop: number;
  hapticFired: boolean;
  samples: MotionSample[];
}

const IDENTITY: Presentation = {
  translateX: 0,
  translateY: 0,
  scale: 1,
  opacity: 1,
  backdrop: 1,
};

const PRESENTATION_KEYS = ["translateX", "translateY", "scale", "opacity", "backdrop"] as const;

const FOCUS_DELAY_MS = 30;
/** Velocity window for the release gesture (Apple's 100 ms sample window). */
const VELOCITY_WINDOW_MS = 100;
const MAX_DRAG_SAMPLES = 10;
/** Vertical owns the gesture; horizontal follows at a deliberate fraction. */
const HORIZONTAL_DRAG_FACTOR = 0.4;
const DISMISS_HEIGHT_FRACTION = 0.35;
const MIN_DISMISS_DISTANCE = 110;
const MAX_DISMISS_DISTANCE = 320;
/** Clamp what a fling can do to the settle spring; trackpads can report huge spikes. */
const MAX_HANDED_VELOCITY = 2600;
/** The photo fades over the last quarter of the flight home to hide the crop mismatch. */
const IMAGE_FADE_FRACTION = 0.25;
const FALLBACK_ENTRANCE_SCALE = 0.96;
const REDUCED_MOTION_SPRING: SpringConfig = { damping: 1, response: 0.2 };

function monotonicNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function createDragState(): DragState {
  return {
    active: false,
    pointerId: -1,
    startClientX: 0,
    startClientY: 0,
    startTranslateX: 0,
    startTranslateY: 0,
    startBackdrop: 1,
    hapticFired: false,
    samples: [],
  };
}

/**
 * Lay the photo out at the largest size that fits the stage (up-scaling small
 * photos like the native viewer does) and return its untransformed rect.
 */
function fitImage(image: HTMLImageElement, stage: HTMLElement): FittedImageRect | null {
  const naturalWidth = image.naturalWidth;
  const naturalHeight = image.naturalHeight;
  if (naturalWidth <= 0 || naturalHeight <= 0) return null;
  const stageRect = stage.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return null;
  const aspect = naturalWidth / naturalHeight;
  let width = stageRect.width;
  let height = width / aspect;
  if (height > stageRect.height) {
    height = stageRect.height;
    width = height * aspect;
  }
  image.style.width = `${width}px`;
  image.style.height = `${height}px`;
  return {
    left: stageRect.left + (stageRect.width - width) / 2,
    top: stageRect.top + (stageRect.height - height) / 2,
    width,
    height,
  };
}

function buildGeometry(fitted: FittedImageRect, origin: PhotoViewerOriginRect | null): Geometry {
  const viewportHeight = window.innerHeight || fitted.height;
  const dismissDistance = clamp(
    fitted.height * DISMISS_HEIGHT_FRACTION,
    MIN_DISMISS_DISTANCE,
    Math.min(MAX_DISMISS_DISTANCE, viewportHeight * 0.45),
  );
  if (!origin || origin.width <= 0 || origin.height <= 0) {
    return { originOffsetX: 0, originOffsetY: 0, originScale: 0, dismissDistance };
  }
  // Uniform "cover" scale: the photo starts exactly cropping the thumbnail's
  // frame (the same content mode the thumbnail uses), never stretched.
  const originScale = Math.max(origin.width / fitted.width, origin.height / fitted.height);
  return {
    originOffsetX: origin.left + origin.width / 2 - (fitted.left + fitted.width / 2),
    originOffsetY: origin.top + origin.height / 2 - (fitted.top + fitted.height / 2),
    originScale,
    dismissDistance,
  };
}

/**
 * In-app photo lightbox with a spatial origin and interactive dismissal.
 *
 * Opening materialises the photo from the tapped thumbnail's rect: springs
 * (SPRING.sheet) drive transform `translate` + `scale` while the ink backdrop
 * fades in — no CSS keyframe entrance. Closing runs the same motion in reverse
 * and only then calls `onClose`, so the photo visibly lands on its thumbnail.
 *
 * The photo can be dragged 1:1 (vertical owns the gesture, horizontal is
 * damped, upward pull is rubber-banded); the backdrop dims with progress, a
 * haptic fires once past the dismiss threshold, and the release is decided by
 * the 100 ms velocity handed into the projected settle. A grab during the exit
 * animation interrupts it from the live presentation value.
 *
 * Escape, backdrop press, focus trap/restore, body scroll lock, the 44 px close
 * button and `touch-action: pinch-zoom` all remain. Reduced motion is an
 * opacity-only cross-fade and disables the drag entirely.
 */
export function PhotoViewer({
  open,
  src,
  label,
  onClose,
  originRect = null,
}: PhotoViewerProps) {
  const { t } = useTranslation();
  const [mounted, setMounted] = useState(false);

  const viewerRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const originRectRef = useRef<PhotoViewerOriginRect | null>(originRect);
  originRectRef.current = originRect;

  const phaseRef = useRef<Phase>("closed");
  const presentationRef = useRef<Presentation>({ ...IDENTITY });
  const geometryRef = useRef<Geometry | null>(null);
  /** While closing, the photo's opacity is derived from its scale so it can't pop. */
  const fadeImageRef = useRef(false);
  /** While dragging/closing, the close chrome fades with the backdrop. */
  const fadeBarRef = useRef(false);
  const springsRef = useRef<SpringHandle[]>([]);
  const animationIdRef = useRef(0);
  const dragRef = useRef<DragState>(createDragState());

  const resolveImageOpacity = useCallback((presentation: Presentation): number => {
    if (!fadeImageRef.current) return presentation.opacity;
    const geometry = geometryRef.current;
    if (!geometry) return presentation.opacity;
    const travel = geometry.originScale - 1;
    if (Math.abs(travel) < 0.001) return presentation.opacity;
    const progress = clamp((presentation.scale - 1) / travel, 0, 1);
    return presentation.opacity * clamp((1 - progress) / IMAGE_FADE_FRACTION, 0, 1);
  }, []);

  const paint = useCallback(() => {
    const presentation = presentationRef.current;
    const image = imgRef.current;
    if (image) {
      image.style.transform = `translate3d(${presentation.translateX}px, ${presentation.translateY}px, 0) scale(${presentation.scale})`;
      image.style.opacity = String(resolveImageOpacity(presentation));
    }
    if (backdropRef.current) {
      backdropRef.current.style.opacity = String(presentation.backdrop);
    }
    if (barRef.current) {
      barRef.current.style.opacity = fadeBarRef.current ? String(presentation.backdrop) : "";
    }
  }, [resolveImageOpacity]);

  const stopAnimations = useCallback(() => {
    animationIdRef.current += 1;
    for (const handle of springsRef.current) handle.stop();
    springsRef.current = [];
  }, []);

  const clearPresentation = useCallback(() => {
    const image = imgRef.current;
    if (image) {
      image.style.transform = "";
      image.style.opacity = "";
    }
    if (backdropRef.current) backdropRef.current.style.opacity = "";
    if (barRef.current) barRef.current.style.opacity = "";
    presentationRef.current = { ...IDENTITY };
  }, []);

  /**
   * Animate every presentation channel to `target` with the house spring. The
   * `translateY` spring receives the gesture's release velocity so the settle
   * continues the throw instead of restarting from rest.
   */
  const animateTo = useCallback(
    (
      target: Presentation,
      options: { velocityY?: number; reduced?: boolean; onComplete?(): void },
    ) => {
      stopAnimations();
      const animationId = animationIdRef.current;
      const from = { ...presentationRef.current };
      const config = options.reduced ? REDUCED_MOTION_SPRING : SPRING.sheet;
      let remaining = PRESENTATION_KEYS.length;
      const finishOne = () => {
        if (animationIdRef.current !== animationId) return;
        remaining -= 1;
        if (remaining === 0) options.onComplete?.();
      };
      for (const key of PRESENTATION_KEYS) {
        const handle = spring({
          from: from[key],
          to: target[key],
          velocity: key === "translateY" ? (options.velocityY ?? 0) : 0,
          config,
          onUpdate(value: number) {
            if (animationIdRef.current !== animationId) return;
            presentationRef.current[key] = value;
            paint();
          },
          onComplete: finishOne,
        });
        springsRef.current.push(handle);
      }
    },
    [paint, stopAnimations],
  );

  const finalizeClose = useCallback(() => {
    if (phaseRef.current === "closed") return;
    phaseRef.current = "closed";
    fadeImageRef.current = false;
    fadeBarRef.current = false;
    dragRef.current.active = false;
    viewerRef.current?.classList.remove("is-dragging");
    setMounted(false);
    onCloseRef.current();
  }, []);

  /** Start the materialise — runs once the photo's natural aspect is known. */
  const beginEntrance = useCallback(() => {
    // A close/grab can land between the load event and this frame; it owns the
    // viewer then, so never restart the materialise underneath it.
    if (phaseRef.current !== "opening") return;
    const image = imgRef.current;
    const stage = stageRef.current;
    if (!image || !stage) return;
    const fitted = fitImage(image, stage);
    const geometry = fitted ? buildGeometry(fitted, originRectRef.current) : null;
    geometryRef.current = geometry;
    phaseRef.current = "opening";
    fadeImageRef.current = false;
    fadeBarRef.current = false;
    const reduced = prefersReducedMotion();
    if (reduced) {
      presentationRef.current = {
        translateX: 0,
        translateY: 0,
        scale: 1,
        opacity: 0,
        backdrop: 0,
      };
    } else if (geometry && geometry.originScale > 0) {
      presentationRef.current = {
        translateX: geometry.originOffsetX,
        translateY: geometry.originOffsetY,
        scale: geometry.originScale,
        opacity: 1,
        backdrop: 0,
      };
    } else {
      presentationRef.current = {
        translateX: 0,
        translateY: 0,
        scale: FALLBACK_ENTRANCE_SCALE,
        opacity: 0,
        backdrop: 0,
      };
    }
    paint();
    animateTo(IDENTITY, {
      reduced,
      onComplete: () => {
        if (phaseRef.current !== "opening") return;
        phaseRef.current = "open";
        clearPresentation();
      },
    });
  }, [animateTo, clearPresentation, paint]);

  /** Close the reader: reverse the spatial motion, then call `onClose`. */
  const requestClose = useCallback(() => {
    if (phaseRef.current === "closed" || phaseRef.current === "closing") return;
    phaseRef.current = "closing";
    const drag = dragRef.current;
    if (drag.active) {
      drag.active = false;
      const image = imgRef.current;
      try {
        image?.releasePointerCapture(drag.pointerId);
      } catch {
        /* capture may already be gone */
      }
      viewerRef.current?.classList.remove("is-dragging");
    }
    const current = presentationRef.current;
    const geometry = geometryRef.current;
    fadeBarRef.current = true;
    if (prefersReducedMotion()) {
      fadeImageRef.current = false;
      animateTo(
        { ...current, backdrop: 0, opacity: 0 },
        { reduced: true, onComplete: finalizeClose },
      );
      return;
    }
    if (geometry && geometry.originScale > 0) {
      fadeImageRef.current = true;
      animateTo(
        {
          translateX: geometry.originOffsetX,
          translateY: geometry.originOffsetY,
          scale: geometry.originScale,
          opacity: 1,
          backdrop: 0,
        },
        { onComplete: finalizeClose },
      );
      return;
    }
    fadeImageRef.current = false;
    animateTo(
      {
        translateX: current.translateX,
        translateY: current.translateY,
        scale: current.scale * 0.98,
        opacity: 0,
        backdrop: 0,
      },
      { onComplete: finalizeClose },
    );
  }, [animateTo, finalizeClose]);

  /** Release without a dismissal: spring everything back to the open state. */
  const settleOpen = useCallback(
    (velocityY: number) => {
      phaseRef.current = "open";
      fadeImageRef.current = false;
      animateTo(IDENTITY, {
        velocityY,
        onComplete: () => {
          if (phaseRef.current !== "open") return;
          clearPresentation();
        },
      });
    },
    [animateTo, clearPresentation],
  );

  /** Release past the threshold: keep the throw and fly home to the thumbnail. */
  const dismissFromDrag = useCallback(
    (velocityY: number) => {
      phaseRef.current = "closing";
      fadeBarRef.current = true;
      const geometry = geometryRef.current;
      const current = presentationRef.current;
      if (geometry && geometry.originScale > 0) {
        fadeImageRef.current = true;
        animateTo(
          {
            translateX: geometry.originOffsetX,
            translateY: geometry.originOffsetY,
            scale: geometry.originScale,
            opacity: 1,
            backdrop: 0,
          },
          { velocityY, onComplete: finalizeClose },
        );
        return;
      }
      fadeImageRef.current = false;
      animateTo(
        {
          translateX: current.translateX,
          translateY: current.translateY,
          scale: 0.92,
          opacity: 0,
          backdrop: 0,
        },
        { velocityY, onComplete: finalizeClose },
      );
    },
    [animateTo, finalizeClose],
  );

  /** Stop tracking the pointer; returns the finished gesture snapshot. */
  const stopDragging = useCallback((): DragState | null => {
    const drag = dragRef.current;
    if (!drag.active) return null;
    drag.active = false;
    viewerRef.current?.classList.remove("is-dragging");
    const image = imgRef.current;
    try {
      image?.releasePointerCapture(drag.pointerId);
    } catch {
      /* capture may already be gone */
    }
    return drag;
  }, []);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLImageElement>) => {
      if (prefersReducedMotion()) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const image = imgRef.current;
      if (!image) return;
      if (dragRef.current.active) return;
      if (phaseRef.current === "closed") return;
      // A grab takes ownership from whatever spring is running, starting from the
      // frame the eye is looking at.
      stopAnimations();
      if (phaseRef.current === "closing") {
        phaseRef.current = "open";
        presentationRef.current.opacity = resolveImageOpacity(presentationRef.current);
      } else if (phaseRef.current === "opening") {
        phaseRef.current = "open";
      }
      fadeImageRef.current = false;
      fadeBarRef.current = true;
      const presentation = presentationRef.current;
      dragRef.current = {
        active: true,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startTranslateX: presentation.translateX,
        startTranslateY: presentation.translateY,
        startBackdrop: presentation.backdrop,
        hapticFired: false,
        samples: [{ time: monotonicNow(), value: event.clientY }],
      };
      viewerRef.current?.classList.add("is-dragging");
      try {
        image.setPointerCapture(event.pointerId);
      } catch {
        /* pointer capture is best-effort (e.g. synthetic events) */
      }
    },
    [resolveImageOpacity, stopAnimations],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLImageElement>) => {
      const drag = dragRef.current;
      if (!drag.active || event.pointerId !== drag.pointerId) return;
      const presentation = presentationRef.current;
      const rawDeltaY = event.clientY - drag.startClientY;
      let translateY = drag.startTranslateY + rawDeltaY;
      // Upward pull away from rest is rubber-banded; downward travel is 1:1.
      if (translateY < 0 && drag.startTranslateY >= 0) {
        translateY = -rubberband(-translateY, window.innerHeight || 1);
      }
      presentation.translateX =
        drag.startTranslateX + (event.clientX - drag.startClientX) * HORIZONTAL_DRAG_FACTOR;
      presentation.translateY = translateY;
      // The ink surface dims as the photo is pulled away, and re-solidifies if the
      // finger comes back — even when the gesture interrupted a closing animation.
      const dismissDistance = geometryRef.current?.dismissDistance ?? MIN_DISMISS_DISTANCE;
      const pulledDown = clamp((translateY - drag.startTranslateY) / dismissDistance, 0, 1);
      const pulledBack = clamp((drag.startTranslateY - translateY) / dismissDistance, 0, 1);
      presentation.backdrop = clamp(
        drag.startBackdrop * (1 - pulledDown) + (1 - drag.startBackdrop) * pulledBack,
        0,
        1,
      );
      pushSample(
        drag.samples,
        { time: monotonicNow(), value: event.clientY },
        MAX_DRAG_SAMPLES,
      );
      if (!drag.hapticFired && translateY >= dismissDistance) {
        drag.hapticFired = true;
        hapticImpact();
      }
      paint();
    },
    [paint],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLImageElement>) => {
      const drag = dragRef.current;
      if (!drag.active || event.pointerId !== drag.pointerId) return;
      pushSample(
        drag.samples,
        { time: monotonicNow(), value: event.clientY },
        MAX_DRAG_SAMPLES,
      );
      const finished = stopDragging();
      if (!finished) return;
      const velocity = clamp(
        velocityOver(finished.samples, VELOCITY_WINDOW_MS),
        -MAX_HANDED_VELOCITY,
        MAX_HANDED_VELOCITY,
      );
      const dismissDistance = geometryRef.current?.dismissDistance ?? MIN_DISMISS_DISTANCE;
      const translateY = presentationRef.current.translateY;
      const projected = translateY + projectMomentum(velocity);
      if (translateY >= dismissDistance || projected >= dismissDistance) {
        dismissFromDrag(velocity);
        return;
      }
      settleOpen(velocity);
    },
    [dismissFromDrag, settleOpen, stopDragging],
  );

  const handlePointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLImageElement>) => {
      const drag = dragRef.current;
      if (!drag.active || event.pointerId !== drag.pointerId) return;
      stopDragging();
      settleOpen(0);
    },
    [settleOpen, stopDragging],
  );

  const handleLostPointerCapture = useCallback(() => {
    if (!dragRef.current.active) return;
    stopDragging();
    settleOpen(0);
  }, [settleOpen, stopDragging]);

  const handleSurfaceMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget) requestClose();
    },
    [requestClose],
  );

  /* ---- mount/unmount lifecycle: claim or release the rendered overlay ---- */
  useEffect(() => {
    const shouldBeOpen = open && src !== null;
    if (shouldBeOpen) {
      if (phaseRef.current !== "closed") return;
      phaseRef.current = "opening";
      geometryRef.current = null;
      presentationRef.current = { translateX: 0, translateY: 0, scale: 1, opacity: 0, backdrop: 0 };
      fadeImageRef.current = false;
      fadeBarRef.current = false;
      dragRef.current = createDragState();
      setMounted(true);
      return;
    }
    if (phaseRef.current === "opening" || phaseRef.current === "open") requestClose();
  }, [open, src, requestClose]);

  /* ---- focus trap, Escape, body scroll lock, focus restore ---- */
  useEffect(() => {
    if (!mounted) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(() => {
      viewerRef.current?.querySelector<HTMLElement>("button")?.focus();
    }, FOCUS_DELAY_MS);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        requestClose();
        return;
      }
      // Single-control dialog: keep Tab inside instead of letting focus wander behind it.
      if (event.key === "Tab") {
        event.preventDefault();
        viewerRef.current?.querySelector<HTMLElement>("button")?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown, true);
      document.body.style.overflow = previousOverflow;
      restoreRef.current?.focus();
    };
  }, [mounted, requestClose]);

  /* ---- entrance: wait for the photo's natural size, then materialise ---- */
  useEffect(() => {
    if (!mounted) return;
    const image = imgRef.current;
    if (!image) return;
    let cancelled = false;
    let frame = 0;
    let loadHandler: (() => void) | null = null;

    const detachLoader = () => {
      if (!loadHandler) return;
      image.removeEventListener("load", loadHandler);
      image.removeEventListener("error", loadHandler);
      loadHandler = null;
    };
    const start = () => {
      if (cancelled) return;
      // One frame so the fitted layout is committed before it is measured.
      frame = window.requestAnimationFrame(() => {
        if (cancelled) return;
        beginEntrance();
      });
    };
    if (image.complete && image.naturalWidth > 0) {
      start();
    } else {
      loadHandler = start;
      image.addEventListener("load", loadHandler);
      image.addEventListener("error", loadHandler);
    }

    return () => {
      cancelled = true;
      if (frame) window.cancelAnimationFrame(frame);
      detachLoader();
    };
  }, [mounted, beginEntrance]);

  /* ---- keep the fitted layout correct through rotation / resize ---- */
  useEffect(() => {
    if (!mounted) return;
    const handleResize = () => {
      if (phaseRef.current !== "open" || dragRef.current.active) return;
      const image = imgRef.current;
      const stage = stageRef.current;
      if (!image || !stage) return;
      const fitted = fitImage(image, stage);
      if (!fitted) return;
      geometryRef.current = buildGeometry(fitted, originRectRef.current);
      presentationRef.current = { ...IDENTITY };
      paint();
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [mounted, paint]);

  /* ---- never leave a spring or a captured pointer running past unmount ---- */
  useEffect(() => {
    return () => {
      stopAnimations();
      dragRef.current.active = false;
      viewerRef.current?.classList.remove("is-dragging");
    };
  }, [stopAnimations]);

  if (!mounted || !src) return null;

  return createPortal(
    <div
      ref={viewerRef}
      className="photo-viewer"
      data-testid="photo-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onMouseDown={handleSurfaceMouseDown}
    >
      <div ref={backdropRef} className="photo-viewer-backdrop" aria-hidden="true" />
      <div ref={stageRef} className="photo-viewer-stage">
        <img
          ref={imgRef}
          className="photo-viewer-img"
          src={src}
          alt={label}
          decoding="async"
          draggable={false}
          style={{ opacity: 0 }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handleLostPointerCapture}
        />
      </div>
      <div ref={barRef} className="photo-viewer-bar">
        <IconButton
          label={t("a11y.close")}
          icon={<IconClose />}
          className="photo-viewer-close"
          onClick={requestClose}
        />
      </div>
    </div>,
    document.body,
  );
}
