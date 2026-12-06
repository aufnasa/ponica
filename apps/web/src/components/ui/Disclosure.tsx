import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { prefersReducedMotion, spring, SPRING, type SpringHandle } from "@/lib/motion";
import { cx, type TestIdProps } from "./cx";
import { IconChevronDown } from "./icons";

export interface DisclosureProps extends TestIdProps {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}

/**
 * The disclosure: native `details.disclosure > summary` (44 px+ hit area,
 * keyboard-operable by the platform) + `.disclosure-body`; the chevron rotates
 * from the open state.
 *
 * The body height is a spring from the live presentation height to the measured
 * content height, so open/close can be caught mid-flight and reversed. `<details
 * open>` stays true while the close spring runs (the platform would hide the body
 * instantly), and the summary click is intercepted so this component owns the
 * state; native keyboard activation still dispatches the same click, so screen-reader
 * and keyboard semantics are unchanged. Reduced motion switches instantly.
 */
export function Disclosure({ summary, children, defaultOpen = false, className, ...rest }: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen);
  /** Keeps `<details open>` on while the close spring animates the body out. */
  const [closing, setClosing] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const springRef = useRef<SpringHandle | null>(null);
  const initializedRef = useRef(false);

  const paintHeight = (height: number) => {
    const body = bodyRef.current;
    if (!body) return;
    body.style.height = `${height}px`;
    body.style.overflow = "hidden";
  };

  const releaseHeight = () => {
    const body = bodyRef.current;
    if (!body) return;
    body.style.height = "";
    body.style.overflow = "";
  };

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    if (!initializedRef.current) {
      initializedRef.current = true;
      if (open) releaseHeight();
      else paintHeight(0);
      return;
    }
    springRef.current?.stop();
    springRef.current = null;
    // The body's current rendered height is the live presentation value.
    const from = body.getBoundingClientRect().height;
    if (prefersReducedMotion()) {
      if (open) releaseHeight();
      else {
        paintHeight(0);
        setClosing(false);
      }
      return;
    }
    let target = 0;
    if (open) {
      // Measure the natural height with the live height taken out of the way, then
      // restore the presentation height before the first spring frame.
      body.style.height = "auto";
      body.style.overflow = "";
      target = body.getBoundingClientRect().height;
      body.style.overflow = "hidden";
      body.style.height = `${from}px`;
    }
    springRef.current = spring({
      from,
      to: target,
      config: SPRING.control,
      onUpdate: paintHeight,
      onComplete: () => {
        springRef.current = null;
        if (open) {
          releaseHeight();
        } else {
          paintHeight(0);
          setClosing(false);
        }
      },
    });
  }, [open]);

  useLayoutEffect(
    () => () => {
      springRef.current?.stop();
    },
    [],
  );

  const toggle = () => {
    if (open) {
      setClosing(true);
      setOpen(false);
    } else {
      setClosing(false);
      setOpen(true);
    }
  };

  return (
    <details
      className={cx("disclosure", open && "is-open", className)}
      open={open || closing}
      data-testid={rest["data-testid"]}
    >
      <summary
        onClick={(event) => {
          // Own the open state so the height spring can run; the native toggle would
          // hide the body before the close animation could play.
          event.preventDefault();
          toggle();
        }}
      >
        {summary}
        <IconChevronDown size={16} aria-hidden="true" className="disclosure-chevron" />
      </summary>
      <div ref={bodyRef} className="disclosure-body">{children}</div>
    </details>
  );
}
