import { useTranslation } from "@/lib/i18n";
import { AppLink } from "../ui/TextLink";
import { IconChevronLeft } from "../ui/icons";
import { BrandMark, BrandWordmark } from "./BrandMark";

export interface TopbarProps {
  titleKey: string;
  /** True once the page content has scrolled beneath the bar (scroll edge effect). */
  elevated?: boolean;
  /** Pushed screens show the top-bar back control instead of the brand. */
  backLabel?: string;
  onBack?(): void;
}

/**
 * Mobile top bar (< 56rem), following the shared shell's TopBar: the brand (or a back
 * control on pushed screens) and an inline title that fades in once the page
 * title scrolls away. Due work is surfaced by the Hari Ini tab and the
 * dashboard itself — there is no notification centre, so there is no bell.
 */
export function Topbar({ titleKey, elevated = false, backLabel, onBack }: TopbarProps) {
  const { t } = useTranslation();
  const isDetail = Boolean(backLabel && onBack);
  const className = [
    "topbar",
    elevated ? "is-elevated" : "",
    elevated ? "is-condensed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <header className={className} data-testid="topbar">
      <div className="topbar-inner">
        {isDetail ? (
          <button type="button" className="topbar-back" onClick={onBack} aria-label={t("a11y.back")}>
            <IconChevronLeft aria-hidden="true" />
            <span>{backLabel}</span>
          </button>
        ) : (
          <AppLink to="/" className="topbar-brand" aria-label={t("app.name")}>
            <BrandMark />
            <BrandWordmark className="topbar-brand-name" />
          </AppLink>
        )}

        <span className="topbar-inline-title" aria-hidden="true">
          {t(titleKey)}
        </span>
      </div>
      {/* Decorative scroll edge: an opaque canvas→transparent gradient below the bar,
          never a translucent material (Safari 26 status tint stays on the canvas). */}
      <span className="topbar-scroll-edge" aria-hidden="true" />
    </header>
  );
}
