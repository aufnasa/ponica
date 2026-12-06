import { useSyncExternalStore } from "react";
import { useTranslation } from "@/lib/i18n";
import { getOfflineStatus, subscribeOfflineStatus } from "@/lib/offline";
import { IconCloudOff } from "../ui/icons";

/** Visible offline banner; log writes are queued and replayed on reconnect. */
export function OfflineBanner() {
  const { t } = useTranslation();
  const status = useSyncExternalStore(subscribeOfflineStatus, getOfflineStatus, getOfflineStatus);

  if (status.online) return null;

  return (
    <div className="offline-banner" role="status" data-testid="offline-banner">
      <span className="note-icon" aria-hidden="true">
        <IconCloudOff />
      </span>
      <div className="banner-body">
        <p className="banner-title">{t("pwa.offlineTitle")}</p>
        <p className="banner-text">
          {t("pwa.offlineBody")}
          {status.pending > 0 ? ` · ${status.pending}` : ""}
        </p>
      </div>
    </div>
  );
}
