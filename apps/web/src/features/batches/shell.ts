/**
 * Single place that binds this feature to the shell API (`@/lib/*`, `@/router`).
 * The shell is written in parallel; if a path or export moves, this is the only file to fix.
 */
export { useBatchId, navigateTo } from "@/router";
export { ApiError } from "@/lib/api";
export {
  useBatch,
  useLogs,
  useSystems,
  useCrops,
  useCreateBatch,
  useDeleteLog,
  useAdvanceStage,
  useAbTopUp,
  useAiScan,
  useCancelBatch,
} from "@/lib/hooks";
export {
  useNow,
  formatDate,
  formatDateShort,
  formatWeekdayDate,
  formatRelativeDay,
  formatDateTime,
  formatSlotCount,
} from "@/lib/format";
export { useLocale, useTranslation } from "@/lib/i18n";
export { compressImage, revokePreviewUrl } from "@/lib/image";
