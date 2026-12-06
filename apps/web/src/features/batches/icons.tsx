/**
 * Batch feature icon bridge. The shell owns the shared icon set; this module only
 * exposes the glyphs the batch screens use under the names they were written with.
 * Swapping the app icon library stays a one-file change in `components/ui/icons.tsx`.
 */
export {
  IconAlertCircle as AlertCircleIcon,
  IconAlertTriangle as AlertTriangleIcon,
  IconArrowLeft as BackIcon,
  IconCheckCircle as CheckCircleIcon,
  IconCheck as CheckIcon,
  IconChevronRight as ChevronRightIcon,
  IconDroplet as DropIcon,
  IconHarvest as BasketIcon,
  IconEdit as EditIcon,
  IconMore as MoreIcon,
  IconNote as NoteIcon,
  IconRefresh as RefreshIcon,
  IconCamera as CameraIcon,
  IconPhoto as ImageIcon,
  IconSprout as SproutIcon,
  IconTrash as TrashIcon,
} from "@/components/ui/icons";
