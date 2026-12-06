import type {
  Batch,
  BatchLog,
  BatchView,
  Crop,
  HealthStatus,
  HydroMethod,
  HydroSystem,
  LogType,
  LogView,
  Stage,
  Tone,
  User,
} from "@ponica/shared";
import { userStatusForPasswordHash } from "../services/household.js";
import type {
  BatchLogRow,
  BatchRow,
  CropRow,
  HydroSystemRow,
  UserRow,
} from "./schema.js";

/**
 * Row -> shared API view-model mappers. Keeping them pure makes the JSON shape auditable
 * against `packages/shared/src/types.ts`.
 */

/** `household_id` is internal scoping data and is never exposed through the API. */
export function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    isOwner: row.isOwner,
    status: userStatusForPasswordHash(row.passwordHash),
    createdAt: row.createdAt,
  };
}

export function toCrop(row: CropRow): Crop {
  return {
    id: row.id,
    userId: row.userId,
    nameEn: row.nameEn,
    nameMs: row.nameMs,
    isPreset: row.isPreset,
    germinationDays: row.germinationDays,
    seedlingDays: row.seedlingDays,
    vegetativeDays: row.vegetativeDays,
    abIntervalDays: row.abIntervalDays,
    notesEn: row.notesEn,
    notesMs: row.notesMs,
    tone: row.tone as Tone,
  };
}

export function toHydroSystem(row: HydroSystemRow): HydroSystem {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    method: row.method as HydroMethod,
    totalSlots: row.totalSlots,
    defaultAbIntervalDays: row.defaultAbIntervalDays,
    createdAt: row.createdAt,
  };
}

export function toBatch(row: BatchRow): Batch {
  return {
    id: row.id,
    userId: row.userId,
    systemId: row.systemId,
    cropId: row.cropId,
    nextCropId: row.nextCropId,
    slotsUsed: row.slotsUsed,
    stage: row.stage as Stage,
    startedAt: row.startedAt,
    transplantedAt: row.transplantedAt,
    stageChangedAt: row.stageChangedAt,
    expectedHarvestAt: row.expectedHarvestAt,
    nextGerminateAt: row.nextGerminateAt,
    nextAbDueAt: row.nextAbDueAt,
    parentBatchId: row.parentBatchId,
    status: row.status as Batch["status"],
    createdAt: row.createdAt,
  };
}

export function toBatchLog(row: BatchLogRow): BatchLog {
  return {
    id: row.id,
    batchId: row.batchId,
    userId: row.userId,
    logType: row.logType as LogType,
    note: row.note,
    photoR2Key: row.photoR2Key,
    aiHealthStatus: (row.aiHealthStatus as HealthStatus | null) ?? null,
    aiRawJson: row.aiRawJson,
    createdAt: row.createdAt,
  };
}

/** Photos are private and always served through the authenticated proxy route. */
export function photoUrlFor(r2Key: string | null): string | null {
  if (!r2Key) return null;
  return `/api/photos/${r2Key}`;
}

export function toLogView(row: BatchLogRow): LogView {
  return { ...toBatchLog(row), photoUrl: photoUrlFor(row.photoR2Key) };
}

export function toBatchViewBase(
  row: BatchRow,
  crop: CropRow,
  system: HydroSystemRow,
  extras: {
    nextCrop: CropRow | null;
    childBatchId: string | null;
    parentCrop: CropRow | null;
  },
): BatchView {
  return {
    ...toBatch(row),
    crop: toCrop(crop),
    system: {
      id: system.id,
      name: system.name,
      method: system.method as HydroMethod,
      totalSlots: system.totalSlots,
    },
    nextCrop: extras.nextCrop ? toCrop(extras.nextCrop) : null,
    childBatchId: extras.childBatchId,
    parentCrop: extras.parentCrop ? toCrop(extras.parentCrop) : null,
  };
}
