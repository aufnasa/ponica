import { useState, useEffect, useRef, type ReactNode } from "react";
import { hapticError, hapticSuccess } from "./haptics";

/**
 * Minimal toast store. `toast.success/error/info` works from anywhere (including
 * mutation hooks) once `<ToastProvider>` is mounted by the app shell.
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
  const timers = useRef(new Map<number, number>());

  useEffect(() => {
    const timersRef = timers.current;
    const push = (item: ToastItem) => {
      setItems((current) => [...current, item].slice(-MAX_VISIBLE));
      const timer = window.setTimeout(() => {
        setItems((current) => current.filter((entry) => entry.id !== item.id));
        timersRef.delete(item.id);
      }, DURATIONS[item.tone]);
      timersRef.set(item.id, timer);
    };
    listener = push;
    while (pending.length > 0) {
      const next = pending.shift();
      if (next) push(next);
    }
    return () => {
      listener = null;
      for (const timer of timersRef.values()) window.clearTimeout(timer);
      timersRef.clear();
    };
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
          <div
            key={item.id}
            className={`toast toast--${item.tone}`}
            data-testid="toast"
            data-tone={item.tone}
          >
            <ToastIcon tone={item.tone} />
            <span>{item.message}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function ToastIcon({ tone }: { tone: ToastTone }) {
  if (tone === "success") {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (tone === "error") {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5" strokeLinecap="round" />
        <circle cx="12" cy="16.5" r="1" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 10.5V17" strokeLinecap="round" />
      <circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}
