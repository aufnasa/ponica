import { useState } from "react";
import { useTranslation } from "@/lib/i18n";
import { useVersion } from "@/lib/hooks";
import { applyUpdate, reloadPage, useUpdateState } from "@/pwa";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { IconClose } from "../ui/icons";

const DISMISS_KEY = "ponica.updateDismissed";

function readDismissedKey(): string | null {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

/**
 * In-flow update banner: the waiting service-worker update and/or a newer upstream
 * release from `/api/version`. One primary "Muat semula" + dismiss; never auto-reloads.
 */
export function UpdateBanner() {
  const { t } = useTranslation();
  const version = useVersion();
  const update = useUpdateState();
  const [dismissedKey, setDismissedKey] = useState<string | null>(() => readDismissedKey());

  const showWorkerUpdate = update.needRefresh;
  const showVersionUpdate = version.data?.updateAvailable === true;
  const key = showWorkerUpdate ? "worker" : version.data?.latest ?? "";

  if (!showWorkerUpdate && !showVersionUpdate) return null;
  if (dismissedKey === key) return null;

  const dismiss = () => {
    setDismissedKey(key);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, key);
    } catch {
      /* ignore */
    }
  };

  const reload = () => {
    if (showWorkerUpdate) applyUpdate();
    else reloadPage();
  };

  return (
    <div className="update-banner" role="status" data-testid="update-banner">
      <div className="banner-body">
        <p className="banner-title">{t("pwa.updateTitle")}</p>
        <p className="banner-text">{t("pwa.updateBody")}</p>
      </div>
      <div className="banner-actions">
        <Button
          size="sm"
          variant="primary"
          onClick={reload}
          data-testid="update-reload"
          loading={update.applying}
        >
          {t("pwa.reload")}
        </Button>
        <IconButton label={t("actions.dismiss")} icon={<IconClose size={18} />} onClick={dismiss} />
      </div>
    </div>
  );
}
