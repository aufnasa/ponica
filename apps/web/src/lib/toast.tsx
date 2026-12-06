import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { hapticError, hapticImpact, hapticSuccess } from "./haptics";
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
} from "./motion";
import { IconAlertCircle, IconCheckCircle, IconInfo } from "@/components/ui/icons";

/**
 * Minimal toast store. `toast.success/error/info` works from anywhere (including
 * mutation hooks) once `<ToastProvider>` is mounted by the app shell.
 *
 * Each toast is a small physical surface: it springs in from 8px below, can be
 * swiped up 1:1 with the finger (hard-clamped at -48px, velocity/projection
 * decides dismiss vs spring back) and springs out before the row is removed.
 * The auto-dismiss timer pauses while the toast is hovered, focused or being
 * dragged, then resumes with the time it had left.
 */

type ToastTone = "success" | "error" | "info";

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastApi {
  show(message: string, tone?: ToastTone): void;
  success(message: string): void;
  error(message: string): void;
  info(message: string): void;
}

const DURATIONS: Record<ToastTone, number> = { success: 3_500, info: 4_500, error: 6_500 };
const MAX_VISIBLE = 3;

/** Entrance offset and the swipe-up travel limit, in px. */
const ENTER_OFFSET = 8;
const SWIPE_LIMIT = 48;
/** Swipe-up past this distance (or its momentum projection) dismisses. */
const SWIPE_DISMISS = 24;
const SWIPE_VELOCITY = 500;
const VELOCITY_WINDOW_MS = 100;

let seq = 0;
let listener: ((toast: ToastItem) => void) | null = null;
const pending: ToastItem[] = [];

function emit(message: string, tone: ToastTone): void {
  if (!message) return;
  // Meaningful commits get a haptic on devices that support it — same tick as the toast.
  if (tone === "success") hapticSuccess();
  else if (tone === "error") hapticError();
  const item: ToastItem = { id: ++seq, message, tone };
  if (listener) listener(item);
  else pending.push(item);
}

export const toast: ToastApi = {
  show: (message, tone = "info") => emit(message, tone),
  success: (message) => emit(message, "success"),
  error: (message) => emit(message, "error"),
  info: (message) => emit(message, "info"),
};

export function useToast(): ToastApi {
  return toast;
}

/** Renders the live region; mount exactly once, inside the shell. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const push = (item: ToastItem) => {
      setItems((current) => [...current, item].slice(-MAX_VISIBLE));
    };
    listener = push;
    while (pending.length > 0) {
      const next = pending.shift();
      if (next) push(next);
    }
    return () => {
      listener = null;
      pending.length = 0;
    };
  }, []);

  const remove = useCallback((id: number) => {
    setItems((current) => current.filter((entry) => entry.id !== id));
  }, []);

  return (
    <>
      {children}
      <div
        className="toast-region"
        role="status"
        aria-live="polite"
        aria-atomic="false"
        data-testid="toast-region"
      >
        {items.map((item) => (
          <ToastRow
            key={item.id}
            item={item}
            duration={DURATIONS[item.tone]}
            onRemove={remove}
          />
        ))}
      </div>
    </>
  );
}

interface ToastDragState {
  active: boolean;
  pointerId: number;
  startClientY: number;
  startTranslate: number;
  currentY: number;
  samples: MotionSample[];
  /** One haptic per gesture, the first time the swipe reads as a dismissal. */
  thresholdHaptic: boolean;
}

function createDragState(): ToastDragState {
  return {
    active: false,
    pointerId: -1,
    startClientY: 0,
    startTranslate: 0,
    currentY: 0,
    samples: [],
    thresholdHaptic: false,
  };
}

function monotonicNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function ToastRow({
  item,
  duration,
  onRemove,
}: {
  item: ToastItem;
  duration: number;
  onRemove(id: number): void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const springRef = useRef<SpringHandle | null>(null);
  const dragRef = useRef<ToastDragState>(createDragState());
  /** Live presentation, so a grab can interrupt the entrance at its current value. */
  const presentationRef = useRef({ y: 0, opacity: 1 });
  const timerRef = useRef(0);
  const remainingRef = useRef(duration);
  const startedAtRef = useRef(0);
  const pausedRef = useRef(false);
  const exitingRef = useRef(false);
  const removedRef = useRef(false);

  const paint = (y: number, opacity: number) => {
    presentationRef.current.y = y;
    presentationRef.current.opacity = opacity;
    const card = cardRef.current;
    if (!card) return;
    card.style.transform = `translate3d(0, ${y}px, 0)`;
    card.style.opacity = String(opacity);
  };

  const paintRest = () => {
    const card = cardRef.current;
    if (!card) return;
    card.style.transform = "";
    card.style.opacity = "";
    presentationRef.current = { y: 0, opacity: 1 };
  };

  const stopMotion = () => {
    springRef.current?.stop();
    springRef.current = null;
  };

  const finish = () => {
    if (removedRef.current) return;
    removedRef.current = true;
    window.clearTimeout(timerRef.current);
    timerRef.current = 0;
    onRemove(item.id);
  };

  /** Spring the row out, then remove it. Reduced motion removes it immediately. */
  const beginExit = (direction: 1 | -1, velocity = 0) => {
    if (exitingRef.current || removedRef.current) return;
    exitingRef.current = true;
    window.clearTimeout(timerRef.current);
    timerRef.current = 0;
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    const fromY = presentationRef.current.y;
    const fromOpacity = presentationRef.current.opacity;
    // Reverse the entrance for a timer dismissal (down); a swipe leaves upward,
    // the direction the finger threw it.
    const toY = direction > 0 ? ENTER_OFFSET : -SWIPE_LIMIT - ENTER_OFFSET;
    const travel = toY - fromY || 1;
    stopMotion();
    springRef.current = spring({
      from: fromY,
      to: toY,
      velocity,
      config: SPRING.default,
      onUpdate: (y) => {
        const progress = clamp((y - fromY) / travel, 0, 1);
        paint(y, fromOpacity * (1 - progress));
      },
      onComplete: () => {
        springRef.current = null;
        finish();
      },
    });
  };

  /* ---- auto-dismiss timer: paused on hover/focus/drag, resumed after ---- */

  const pauseTimer = () => {
    if (pausedRef.current || timerRef.current === 0) return;
    pausedRef.current = true;
    window.clearTimeout(timerRef.current);
    timerRef.current = 0;
    remainingRef.current = Math.max(0, remainingRef.current - (monotonicNow() - startedAtRef.current));
  };

  const resumeTimer = () => {
    if (!pausedRef.current || exitingRef.current || removedRef.current) return;
    pausedRef.current = false;
    if (remainingRef.current <= 0) {
      beginExit(1);
      return;
    }
    startedAtRef.current = monotonicNow();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = 0;
      beginExit(1);
    }, remainingRef.current);
  };

  const startTimer = () => {
    if (exitingRef.current || removedRef.current) return;
    pausedRef.current = false;
    startedAtRef.current = monotonicNow();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = 0;
      beginExit(1);
    }, remainingRef.current);
  };

  /* ---- entrance spring + timer lifecycle ---- */

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (card && !prefersReducedMotion()) {
      presentationRef.current = { y: ENTER_OFFSET, opacity: 0 };
      card.style.transform = `translate3d(0, ${ENTER_OFFSET}px, 0)`;
      card.style.opacity = "0";
      springRef.current = spring({
        from: 0,
        to: 1,
        config: SPRING.default,
        onUpdate: (progress) => paint(ENTER_OFFSET * (1 - progress), progress),
        onComplete: () => {
          springRef.current = null;
          paintRest();
        },
      });
    } else if (card) {
      // Reduced motion: no transform is ever written; the row is simply present.
      card.style.transform = "";
      card.style.opacity = "";
    }
    startTimer();
    return () => {
      stopMotion();
      window.clearTimeout(timerRef.current);
      timerRef.current = 0;
    };
    // Runs once: the row is created and destroyed with its toast item.
  }, []);

  /* ---- swipe-up to dismiss (direct manipulation, then a spring) ---- */

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // An already-exiting toast is on its way out; let that spring finish.
    if (prefersReducedMotion() || exitingRef.current || removedRef.current) return;
    pauseTimer();
    stopMotion();
    const card = cardRef.current;
    if (!card) return;
    const liveY = presentationRef.current.y;
    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startClientY: event.clientY,
      startTranslate: liveY,
      currentY: liveY,
      samples: [{ time: monotonicNow(), value: event.clientY }],
      thresholdHaptic: false,
    };
    try {
      card.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is best-effort */
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    const delta = event.clientY - drag.startClientY;
    // 1:1 while the finger is up, clamped at the 48px limit (the surface cannot be
    // pulled past the point where iOS toasts stop tracking).
    const next = clamp(drag.startTranslate + delta, -SWIPE_LIMIT, ENTER_OFFSET);
    drag.currentY = next;
    pushSample(drag.samples, { time: monotonicNow(), value: event.clientY });
    paint(next, presentationRef.current.opacity);
    if (!drag.thresholdHaptic && next <= -SWIPE_DISMISS) {
      drag.thresholdHaptic = true;
      hapticImpact();
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    drag.active = false;
    try {
      cardRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      /* capture may already be gone */
    }
    pushSample(drag.samples, { time: monotonicNow(), value: event.clientY });
    const velocity = velocityOver(drag.samples, VELOCITY_WINDOW_MS);
    const projected = drag.currentY + projectMomentum(velocity);
    const dismiss =
      drag.currentY <= -SWIPE_DISMISS || projected < -SWIPE_LIMIT || velocity < -SWIPE_VELOCITY;
    if (dismiss) {
      if (!drag.thresholdHaptic) {
        drag.thresholdHaptic = true;
        hapticImpact();
      }
      beginExit(-1, velocity);
      return;
    }
    // Spring back to rest from wherever the finger left it.
    const fromY = drag.currentY;
    stopMotion();
    springRef.current = spring({
      from: fromY,
      to: 0,
      velocity,
      config: SPRING.control,
      onUpdate: (y) => paint(y, presentationRef.current.opacity),
      onComplete: () => {
        springRef.current = null;
        paintRest();
      },
    });
    resumeTimer();
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active || event.pointerId !== drag.pointerId) return;
    drag.active = false;
    stopMotion();
    const fromY = drag.currentY;
    springRef.current = spring({
      from: fromY,
      to: 0,
      config: SPRING.control,
      onUpdate: (y) => paint(y, presentationRef.current.opacity),
      onComplete: () => {
        springRef.current = null;
        paintRest();
      },
    });
    resumeTimer();
  };

  return (
    <div
      ref={cardRef}
      className={`toast is-${item.tone}`}
      data-testid="toast"
      data-tone={item.tone}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerCancel}
      onPointerEnter={pauseTimer}
      onPointerLeave={() => {
        if (!dragRef.current.active) resumeTimer();
      }}
      onFocus={pauseTimer}
      onBlur={resumeTimer}
    >
      <ToastIcon tone={item.tone} />
      <span>{item.message}</span>
    </div>
  );
}

function ToastIcon({ tone }: { tone: ToastTone }) {
  if (tone === "success") return <IconCheckCircle />;
  if (tone === "error") return <IconAlertCircle />;
  return <IconInfo />;
}
