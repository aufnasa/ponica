import { useTranslation } from "@/lib/i18n";
import { BrandMark, BrandWordmark } from "./BrandMark";
import "./session-splash.css";

/**
 * Boot splash shown while the session is being resolved, before the router renders
 * either the app shell or `/masuk`. Mirrors the auth card's language: compact brand
 * mark + lowercase wordmark, three pulsing skeleton lines and one calm caption, all
 * on the canvas with a single hairline card (Ponica has no elevation shadows).
 *
 * `role="status"` + `aria-live="polite"` announce the caption once; the skeleton is
 * decorative. `prefers-reduced-motion` stops the pulse (session-splash.css).
 */
export function SessionSplash() {
  const { t } = useTranslation();
  return (
    <div className="auth-splash session-splash" role="status" aria-live="polite" aria-busy="true">
      <div className="session-splash-card">
        <span className="session-splash-brand">
          <BrandMark />
          <BrandWordmark className="session-splash-word" />
        </span>
        <div className="session-splash-skeleton" aria-hidden="true">
          <span className="session-splash-line session-splash-line--title" />
          <span className="session-splash-line" />
          <span className="session-splash-line session-splash-line--short" />
        </div>
        <p className="session-splash-caption">{t("boot.caption")}</p>
      </div>
    </div>
  );
}
