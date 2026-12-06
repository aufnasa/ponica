import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/lib/i18n";
import { IconButton } from "./IconButton";
import { IconClose } from "./icons";
import "./photo-viewer.css";

export interface PhotoViewerProps {
  open: boolean;
  src: string | null;
  /** Translated description of the photo; also the dialog's accessible name. */
  label: string;
  onClose(): void;
}

/**
 * In-app photo lightbox (the native pattern: the photo opens in the app, not a new tab).
 * Dark ink backdrop, safe-area close button, Escape + backdrop-tap to close, focus
 * restore, and `touch-action: pinch-zoom` so the platform's own pinch gesture still works.
 */
export function PhotoViewer({ open, src, label, onClose }: PhotoViewerProps) {
  const { t } = useTranslation();
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(() => {
      viewerRef.current?.querySelector<HTMLElement>("button")?.focus();
    }, 30);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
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
  }, [open]);

  if (!open || !src) return null;

  return createPortal(
    <div
      ref={viewerRef}
      className="photo-viewer"
      data-testid="photo-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="photo-viewer-bar">
        <IconButton
          label={t("a11y.close")}
          icon={<IconClose />}
          className="photo-viewer-close"
          onClick={onClose}
        />
      </div>
      <img className="photo-viewer-img" src={src} alt={label} decoding="async" />
    </div>,
    document.body,
  );
}
