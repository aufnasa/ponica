import { useState } from "react";
import { useTranslation } from "@/lib/i18n";
import { usePushState } from "@/lib/push";
import { toast } from "@/lib/toast";
import { Button } from "../ui/Button";
import { cx, type TestIdProps } from "../ui/cx";
import {
  IconAlertTriangle,
  IconBell,
  IconDroplet,
  IconHarvest,
  IconInfo,
  IconSeedling,
} from "../ui/icons";
import "./product.css";

const DISMISS_KEY = "ponica.pushPromptDismissed";

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    window.localStorage.setItem(DISMISS_KEY, "1");
  } catch {
    /* ignore */
  }
}

export interface PushPromptProps extends TestIdProps {
  variant?: "card" | "compact";
  className?: string;
}

/**
 * Self-contained morning-reminder opt-in. Card composition: identity
 * tile + card head, three reminder chips, then the primary/secondary actions.
 * Explains the reminders before the browser prompt and never triggers it on load;
 * dismissal is persisted.
 */
export function PushPrompt({ variant = "card", className, ...rest }: PushPromptProps) {
  const { t } = useTranslation();
  const push = usePushState();
  const [dismissed, setDismissed] = useState<boolean>(() => readDismissed());

  if (dismissed || push.loading) return null;
  // iOS Safari tab: the Home Screen app is required; Settings carries that instruction
  // instead of a prompt whose button cannot succeed here.
  if (push.iosNeedsInstall) return null;
  if (!push.supported || push.permission === "denied" || push.subscribed) return null;

  const handleEnable = async () => {
    const enabled = await push.enable();
    if (enabled) toast.success(t("pwa.pushEnabled"));
  };

  const handleDismiss = () => {
    writeDismissed();
    setDismissed(true);
  };

  if (variant === "compact") {
    return (
      <div
        className={cx("card", "push-prompt", "push-prompt--compact", className)}
        data-testid={rest["data-testid"] ?? "push-prompt"}
      >
        <div className="push-prompt-compact">
          <span className="icon-tile tone-jade" aria-hidden="true">
            <IconBell />
          </span>
          <p className="push-prompt-title">{t("pwa.pushPromptTitle")}</p>
          <div className="push-prompt-actions">
            <Button size="sm" variant="primary" onClick={handleEnable} loading={push.busy}>
              {t("pwa.pushPromptEnable")}
            </Button>
            <Button size="sm" variant="ghost" onClick={handleDismiss}>
              {t("pwa.pushPromptLater")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cx("card", "push-prompt", className)}
      data-testid={rest["data-testid"] ?? "push-prompt"}
    >
      <div className="card-head">
        <span className="icon-tile tone-jade" aria-hidden="true">
          <IconBell />
        </span>
        <div className="card-head-text">
          <p className="card-title">{t("pwa.pushPromptTitle")}</p>
          <p className="card-sub">{t("pwa.pushPromptBody")}</p>
        </div>
      </div>
      <div className="card-body push-prompt-body">
        <ul className="push-prompt-list">
          <li>
            <IconSeedling aria-hidden="true" />
            <span>{t("taskKinds.germinate")}</span>
          </li>
          <li>
            <IconDroplet aria-hidden="true" />
            <span>{t("taskKinds.abTopup")}</span>
          </li>
          <li>
            <IconHarvest aria-hidden="true" />
            <span>{t("taskKinds.harvest")}</span>
          </li>
        </ul>
        <div className="note note--inset push-prompt-note">
          <IconInfo className="note-icon" aria-hidden="true" />
          <div className="note-body">
            <p className="note-text">{t("pwa.pushPromptDetail")}</p>
          </div>
        </div>
        {push.error ? (
          <p className="field-error" role="alert">
            <IconAlertTriangle aria-hidden="true" />
            {push.error}
          </p>
        ) : null}
        <div className="push-prompt-actions">
          <Button variant="primary" onClick={handleEnable} loading={push.busy}>
            {t("pwa.pushPromptEnable")}
          </Button>
          <Button variant="ghost" onClick={handleDismiss}>
            {t("pwa.pushPromptLater")}
          </Button>
        </div>
      </div>
    </div>
  );
}
