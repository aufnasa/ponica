import { useState } from "react";
import { useTranslation } from "@/lib/i18n";
import { useVersion } from "@/lib/hooks";
import { applyUpdate, reloadPage, useUpdateState } from "@/pwa";
import { IconButton } from "../ui/IconButton";
import { IconInfo, IconClose } from "../ui/icons";

const DISMISS_KEY = "ponica.updateDismissed";

function readDismissedKey(): string | null {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

/**
 * In-flow update notice (Finora `.note` pattern): the waiting service-worker
 * update and/or a newer upstream release from `/api/version`. One text action
 * "Muat semula" + dismiss; never auto-reloads.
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
    <div className="note note--info" role="status" data-testid="update-banner">
      <IconInfo className="note-icon" aria-hidden="true" />
      <div className="note-body">
        <p className="note-title">{t("pwa.updateTitle")}</p>
        <p className="note-text">{t("pwa.updateBody")}</p>
        <div className="cluster">
          <button type="button" className="text-link note-action" onClick={reload} data-testid="update-reload">
            {t("pwa.reload")}
          </button>
          <IconButton
            label={t("actions.dismiss")}
            icon={<IconClose size={16} />}
            onClick={dismiss}
            className="note-dismiss"
          />
        </div>
      </div>
    </div>
  );
}
