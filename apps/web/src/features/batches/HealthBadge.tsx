import type { HealthStatus } from "@ponica/shared";
import { useTranslation } from "react-i18next";
import { HEALTH_LABEL_KEYS } from "./labels";
import { AlertCircleIcon, AlertTriangleIcon, CheckCircleIcon } from "./icons";
import "./batches-shared.css";

interface HealthBadgeProps {
  status: HealthStatus;
  className?: string;
}

/** AI health result only: text + icon + colour, never colour alone. */
export function HealthBadge({ status, className }: HealthBadgeProps) {
  const { t } = useTranslation("common");
  const toneClass =
    status === "healthy" ? "is-ok" : status === "needs_attention" ? "is-warn" : "is-danger";
  const Icon =
    status === "healthy" ? CheckCircleIcon : status === "needs_attention" ? AlertCircleIcon : AlertTriangleIcon;

  return (
    <span className={["health-badge", toneClass, className].filter(Boolean).join(" ")}>
      <Icon size={14} />
      <span>{t(HEALTH_LABEL_KEYS[status])}</span>
    </span>
  );
}
