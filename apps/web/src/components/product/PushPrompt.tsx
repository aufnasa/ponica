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
  IconSeedling,
} from "../ui/icons";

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
 * Self-contained morning-reminder opt-in. Explains the three reminders before the
 * browser prompt and never triggers that prompt on load; dismissal is persisted.
 */
export function PushPrompt({ variant = "card", className, ...rest }: PushPromptProps) {
  const { t } = useTranslation();
  const push = usePushState();
  const [dismissed, setDismissed] = useState<boolean>(() => readDismissed());

  if (dismissed || push.loading) return null;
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
        className={cx("push-prompt", "push-prompt--compact", className)}
        data-testid={rest["data-testid"] ?? "push-prompt"}
      >
        <span className="push-prompt-icon" aria-hidden="true">
          <IconBell />
        </span>
        <div className="push-prompt-head">
          <p className="push-prompt-title">{t("pwa.pushPromptTitle")}</p>
        </div>
        <div className="push-prompt-actions">
          <Button size="sm" variant="primary" onClick={handleEnable} loading={push.busy}>
            {t("pwa.pushPromptEnable")}
          </Button>
          <Button size="sm" variant="ghost" onClick={handleDismiss}>
            {t("pwa.pushPromptLater")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cx("push-prompt", className)}
      data-testid={rest["data-testid"] ?? "push-prompt"}
    >
      <div className="push-prompt-head">
        <span className="push-prompt-icon" aria-hidden="true">
          <IconBell />
        </span>
        <div>
          <p className="push-prompt-title">{t("pwa.pushPromptTitle")}</p>
          <p className="push-prompt-text">{t("pwa.pushPromptBody")}</p>
        </div>
      </div>
      <ul className="push-prompt-list">
        <li>
          <IconSeedling />
          {t("taskKinds.germinate")}
        </li>
        <li>
          <IconDroplet />
          {t("taskKinds.abTopup")}
        </li>
        <li>
          <IconHarvest />
          {t("taskKinds.harvest")}
        </li>
      </ul>
      <p className="push-prompt-text">{t("pwa.pushPromptDetail")}</p>
      {push.error ? (
        <p className="field-error" role="alert">
          <IconAlertTriangle size={16} />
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
  );
}
