/**
 * Ponica shared domain types — the contract between @ponica/web and @ponica/worker.
 * Timestamps are Unix epoch milliseconds. Calendar days are counted in MYT (UTC+8).
 */

export type Locale = "en" | "ms";

export type HydroMethod = "kratky" | "dwc" | "nft" | "wick";

export type Stage = "germination" | "seedling" | "vegetative" | "ready_to_harvest" | "harvested";

export type BatchStatus = "active" | "completed" | "cancelled";

export type LogType = "stage_change" | "ab_topup" | "ai_scan" | "note" | "harvest";

export type HealthStatus = "healthy" | "needs_attention" | "critical";

/** `ok` = Aman, `due` = Hari ini, `overdue` = Lewat. */
export type TaskState = "ok" | "due" | "overdue";

export type TaskKind = "germinate" | "ab_topup" | "harvest";

export type ThemePreference = "system" | "light" | "dark";

/** `invited` = owner-provisioned account that has not set a password yet. */
export type UserStatus = "active" | "invited";

export type Tone = "leaf" | "water" | "sun" | "clay" | "sky" | "plum" | "slate";

export interface HydroSystem {
  id: string;
  userId: string;
  name: string;
  method: HydroMethod;
  totalSlots: number;
  defaultAbIntervalDays: number;
  createdAt: number;
}

export interface Crop {
  id: string;
  /** null for built-in presets */
  userId: string | null;
  nameEn: string;
  nameMs: string;
  isPreset: boolean;
  germinationDays: number;
  seedlingDays: number;
  vegetativeDays: number;
  abIntervalDays: number;
  notesEn: string | null;
  notesMs: string | null;
  /** Identity tint, never state. */
  tone: Tone;
}

export interface Batch {
  id: string;
  userId: string;
  systemId: string;
  cropId: string;
  nextCropId: string | null;
  slotsUsed: number;
  stage: Stage;
  startedAt: number;
  transplantedAt: number | null;
  /** When the current stage began (set on creation and every stage change). */
  stageChangedAt: number;
  expectedHarvestAt: number;
  nextGerminateAt: number | null;
  nextAbDueAt: number | null;
  parentBatchId: string | null;
  status: BatchStatus;
  createdAt: number;
}

export interface BatchLog {
  id: string;
  batchId: string;
  userId: string;
  logType: LogType;
  note: string | null;
  photoR2Key: string | null;
  aiHealthStatus: HealthStatus | null;
  aiRawJson: string | null;
  createdAt: number;
}

export interface User {
  id: string;
  email: string;
  name: string | null;
  isOwner: boolean;
  status: UserStatus;
  createdAt: number;
}

export interface UserSettings {
  language: Locale;
  theme: ThemePreference;
  pushGerminate: boolean;
  pushAb: boolean;
  pushHarvest: boolean;
}

/** ---------------- API view models ---------------- */

export interface SystemSummary {
  id: string;
  name: string;
  method: HydroMethod;
  totalSlots: number;
}

export interface CropRef {
  id: string;
  nameEn: string;
  nameMs: string;
  tone: Tone;
  isPreset: boolean;
}

export interface BatchView extends Batch {
  crop: Crop;
  system: SystemSummary;
  nextCrop: Crop | null;
  /** Set when a succession child batch already exists. */
  childBatchId: string | null;
  parentCrop: Crop | null;
}

export interface SystemView extends HydroSystem {
  slotsUsed: number;
  activeBatchCount: number;
  /** Earliest due date across the system's active batches (AB or harvest). */
  nextDueAt: number | null;
}

export interface LogView extends BatchLog {
  photoUrl: string | null;
}

export interface TaskItem {
  id: string;
  kind: TaskKind;
  state: TaskState;
  batchId: string;
  systemId: string;
  systemName: string;
  crop: CropRef;
  dueAt: number;
  /** Negative when overdue. In MYT calendar days. */
  daysDelta: number;
  slotsUsed: number;
}

export interface ZeroGapItem {
  batchId: string;
  systemId: string;
  systemName: string;
  crop: CropRef;
  /** Crop planned for the succeeding batch. */
  nextCrop: CropRef | null;
  previousCrop: CropRef;
  harvestAt: number;
  nextGerminateAt: number;
  /** Negative when the germination date has already passed. */
  daysRemaining: number;
  dueNow: boolean;
}

export interface RecentActivity {
  id: string;
  batchId: string;
  logType: LogType;
  note: string | null;
  aiHealthStatus: HealthStatus | null;
  createdAt: number;
  crop: CropRef;
  systemName: string;
}

export interface AiScanResult {
  health_status: HealthStatus;
  estimated_stage: Stage;
  issues_detected: string[];
  recommended_action: string;
  summary: string;
}

export interface DashboardResponse {
  now: number;
  todayKey: string;
  tasks: TaskItem[];
  batches: BatchView[];
  zeroGap: ZeroGapItem[];
  recentLogs: RecentActivity[];
  systemCount: number;
  systems: SystemView[];
  stats: {
    activeBatches: number;
    totalSlots: number;
    usedSlots: number;
    readyToHarvest: number;
    dueToday: number;
  };
}

export interface SystemsResponse {
  systems: SystemView[];
}

export interface CropsResponse {
  crops: Crop[];
}

export interface BatchesResponse {
  batches: BatchView[];
}

export interface BatchResponse {
  batch: BatchView;
}

export interface LogsResponse {
  logs: LogView[];
}

export interface ScanResponse {
  log: LogView;
  result: AiScanResult;
  engine: "workers-ai" | "mock";
  /** Suggested stage if it differs from the batch's current stage. */
  suggestedStage: Stage | null;
}

export interface AuthResponse {
  user: User;
  settings: UserSettings;
}

/** Login step 1: does this e-mail belong to a provisioned account? Never registers. */
export interface IdentifyResponse {
  status: "password_required" | "setup_required";
}

export interface UsersResponse {
  users: User[];
}

export interface UserResponse {
  user: User;
}

/**
 * Owner-only member provisioning response. The invite token is shown once and is the
 * only proof required to claim the account; GET /api/users never returns it again.
 */
export interface CreateUserResponse extends UserResponse {
  inviteToken: string;
  inviteExpiresAt: number;
}

export interface SessionResponse {
  authenticated: boolean;
  user: User | null;
  settings: UserSettings | null;
  hasUsers: boolean;
}

export interface SystemResponse {
  system: SystemView;
}

export interface SystemDetailResponse {
  system: SystemView;
  batches: BatchView[];
}

export interface CropResponse {
  crop: Crop;
}

export interface BatchMutationResponse {
  batch: BatchView;
  log: LogView;
}

export interface LogResponse {
  log: LogView;
}

export interface StartNurseryResponse {
  batch: BatchView;
  parent: BatchView;
}

export interface SettingsResponse {
  settings: UserSettings;
}

export interface TestPushResponse {
  /** Deliveries the push service accepted. */
  sent: number;
  /** Subscriptions stored for the account when the test started (after pruning stale rows). */
  registered: number;
  /** Deliveries the push service rejected (bad VAPID key, bad payload, 5xx). */
  failed: number;
  /** Rows pruned because the push service answered 404/410 (subscription gone). */
  gone: number;
  /** Rows pruned because they predate the current VAPID keypair and cannot be valid. */
  stale: number;
}

export interface MeResponse extends AuthResponse {
  hasUsers: boolean;
}

export interface VapidKeyResponse {
  publicKey: string;
}

export interface SubscribeResponse {
  subscribed: true;
}

export interface VersionResponse {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  releaseNotes: string | null;
  checkedAt: number | null;
}

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    retryAfterSeconds?: number;
  };
}

export type ApiErrorCode =
  | "AUTH_REQUIRED"
  | "INVALID_CREDENTIALS"
  | "SIGNUPS_LOCKED"
  | "EMAIL_TAKEN"
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "SLOTS_EXCEEDED"
  | "RATE_LIMITED"
  | "AI_DAILY_LIMIT_REACHED"
  | "AI_UNAVAILABLE"
  | "UPLOAD_TOO_LARGE"
  | "UNSUPPORTED_IMAGE"
  | "INTERNAL";

export const API_ERROR_CODES = [
  "AUTH_REQUIRED",
  "INVALID_CREDENTIALS",
  "SIGNUPS_LOCKED",
  "EMAIL_TAKEN",
  "INVALID_INPUT",
  "NOT_FOUND",
  "FORBIDDEN",
  "SLOTS_EXCEEDED",
  "RATE_LIMITED",
  "AI_DAILY_LIMIT_REACHED",
  "AI_UNAVAILABLE",
  "UPLOAD_TOO_LARGE",
  "UNSUPPORTED_IMAGE",
  "INTERNAL",
] as const satisfies readonly ApiErrorCode[];
