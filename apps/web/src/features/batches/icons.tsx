import type { ReactElement } from "react";

/** The shell owns the shared icon set; only the gallery icon is feature-local. */
export {
  IconAlertCircle as AlertCircleIcon,
  IconAlertTriangle as AlertTriangleIcon,
  IconCheckCircle as CheckCircleIcon,
  IconCheck as CheckIcon,
  IconDroplet as DropIcon,
  IconHarvest as BasketIcon,
  IconMore as MoreIcon,
  IconNote as NoteIcon,
  IconRefresh as RefreshIcon,
  IconScan as CameraIcon,
  IconSprout as SproutIcon,
} from "@/components/ui/icons";

export function ImageIcon({ size = 20 }: { size?: number }): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m5.5 17 4.2-4.2 3.1 3.1 2.2-2.2 3.5 3.5" />
    </svg>
  );
}
