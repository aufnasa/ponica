import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { hapticSelection } from "@/lib/haptics";
import { prefersReducedMotion, spring, SPRING, type SpringHandle } from "@/lib/motion";
import { cx } from "./cx";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
}

export interface SegmentedProps<T extends string> {
  name: string;
  value: T;
  options: SegmentedOption<T>[];
  onChange(value: T): void;
  label?: string;
  className?: string;
  "data-testid"?: string;
}

interface ThumbRect {
  x: number;
  width: number;
}

/**
 * The segmented control: `.segmented > .segmented-thumb + .segment(.is-active)`,
 * wrapped in a radio-group with roving tabindex and arrow-key navigation
 * (Enter/Space activate through the native button, never through hover).
 *
 * One absolutely-positioned thumb sits behind the labels; on selection it springs
 * from its live rect to the measured active button (transform + width, so nothing
 * else in the row moves). The thumb follows container/label resizes instantly via
 * ResizeObserver + window resize rather than animating a layout change it did not
 * cause. Reduced motion jumps straight to the target.
 */
export function Segmented<T extends string>({
  name,
  value,
  options,
  onChange,
  label,
  className,
  ...rest
}: SegmentedProps<T>) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  const buttonRefs = useRef(new Map<T, HTMLButtonElement>());
  const thumbSpringRef = useRef<SpringHandle | null>(null);
  /** Live thumb presentation, so a second selection can interrupt the first. */
  const thumbRectRef = useRef<ThumbRect>({ x: 0, width: 0 });
  const initializedRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;

  const paintThumb = (rect: ThumbRect) => {
    const thumb = thumbRef.current;
    if (!thumb) return;
    thumbRectRef.current = rect;
    thumb.style.width = `${rect.width}px`;
    thumb.style.transform = `translate3d(${rect.x}px, 0, 0)`;
  };

  /**
   * Measure the active button relative to the segmented padding box (where the
   * absolutely-positioned thumb is laid out) and either spring to it or jump.
   */
  const measureThumb = useCallback(
    (animate: boolean) => {
      const root = rootRef.current;
      const thumb = thumbRef.current;
      const active = buttonRefs.current.get(valueRef.current);
      if (!root || !thumb || !active) return;
      const rootRect = root.getBoundingClientRect();
      const activeRect = active.getBoundingClientRect();
      const target: ThumbRect = {
        x: activeRect.left - rootRect.left - root.clientLeft,
        width: activeRect.width,
      };
      thumbSpringRef.current?.stop();
      thumbSpringRef.current = null;
      const from = thumbRectRef.current;
      const jump =
        !animate ||
        !initializedRef.current ||
        prefersReducedMotion() ||
        (Math.abs(target.x - from.x) < 0.5 && Math.abs(target.width - from.width) < 0.5);
      initializedRef.current = true;
      if (jump) {
        paintThumb(target);
        return;
      }
      thumbSpringRef.current = spring({
        from: 0,
        to: 1,
        config: SPRING.control,
        onUpdate: (progress) => {
          paintThumb({
            x: from.x + (target.x - from.x) * progress,
            width: from.width + (target.width - from.width) * progress,
          });
        },
        onComplete: () => {
          thumbSpringRef.current = null;
          paintThumb(target);
        },
      });
    },
    [],
  );

  /* Selection moved: give the haptic on the causal change, then let the parent own state. */
  const commit = (next: T) => {
    if (next === valueRef.current) return;
    hapticSelection();
    onChange(next);
  };

  useLayoutEffect(() => {
    measureThumb(true);
  }, [value, options.length, measureThumb]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    // A layout resize is not a selection: reposition instantly instead of trailing.
    const relayout = () => measureThumb(false);
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(relayout) : null;
    observer?.observe(root);
    for (const button of buttonRefs.current.values()) observer?.observe(button);
    window.addEventListener("resize", relayout);
    return () => {
      thumbSpringRef.current?.stop();
      thumbSpringRef.current = null;
      observer?.disconnect();
      window.removeEventListener("resize", relayout);
    };
  }, [measureThumb]);

  const selectAt = (index: number) => {
    const option = options[index];
    if (option) commit(option.value);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = options.findIndex((option) => option.value === value);
    let next = index;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = (index + 1) % options.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = (index - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = options.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    selectAt(next);
    const target = options[next];
    if (target) {
      const element = event.currentTarget.querySelector<HTMLButtonElement>(
        `[data-value="${target.value}"]`,
      );
      element?.focus();
    }
  };

  return (
    <div
      ref={rootRef}
      className={cx("segmented", className)}
      role="radiogroup"
      aria-label={label ?? name}
      data-testid={rest["data-testid"]}
      onKeyDown={handleKeyDown}
    >
      {/* Selection layer: the labels stay transparent so the thumb is the only surface. */}
      <span ref={thumbRef} className="segmented-thumb" aria-hidden="true" />
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(element) => {
              if (element) buttonRefs.current.set(option.value, element);
              else buttonRefs.current.delete(option.value);
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-value={option.value}
            className={cx("segment", selected && "is-active")}
            onClick={() => commit(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
