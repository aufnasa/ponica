import type {
  AbTopUpInput,
  AdvanceStageInput,
  ApiErrorCode,
  AuthResponse,
  BatchMutationResponse,
  BatchResponse,
  BatchesResponse,
  CancelBatchInput,
  CreateBatchInput,
  CreateCropInput,
  CreateSystemInput,
  CreateUserInput,
  CreateUserResponse,
  CropResponse,
  CropsResponse,
  DashboardResponse,
  IdentifyInput,
  IdentifyResponse,
  Locale,
  LogResponse,
  LogsResponse,
  NoteInput,
  ScanResponse,
  SessionResponse,
  SetPasswordInput,
  SettingsResponse,
  SignInInput,
  SignUpInput,
  StartNurseryInput,
  StartNurseryResponse,
  SubscribeInput,
  SubscribeResponse,
  SystemDetailResponse,
  SystemResponse,
  SystemsResponse,
  TestPushResponse,
  UpdateBatchInput,
  UpdateCropInput,
  UpdateSettingsInput,
  UpdateSystemInput,
  UsersResponse,
  VapidKeyResponse,
  VersionResponse,
} from "@ponica/shared";
import i18n from "./i18n";

/**
 * Thin typed fetch client over the same-origin Hono API. Every failure becomes an
 * `ApiError` whose message is already localized from the `common` namespace.
 */

const API_BASE = "/api";

const ERROR_KEYS: Record<ApiErrorCode, string> = {
  AUTH_REQUIRED: "errors.authRequired",
  INVALID_CREDENTIALS: "errors.invalidCredentials",
  SIGNUPS_LOCKED: "errors.signupsLocked",
  EMAIL_TAKEN: "errors.emailTaken",
  INVALID_INPUT: "errors.invalid",
  NOT_FOUND: "errors.notFound",
  FORBIDDEN: "errors.forbidden",
  SLOTS_EXCEEDED: "errors.slotsExceeded",
  RATE_LIMITED: "errors.rateLimited",
  AI_DAILY_LIMIT_REACHED: "errors.aiLimit",
  AI_UNAVAILABLE: "errors.aiUnavailable",
  UPLOAD_TOO_LARGE: "errors.uploadTooLarge",
  UNSUPPORTED_IMAGE: "errors.unsupportedImage",
  INTERNAL: "errors.internal",
};

function localizeApiError(code: ApiErrorCode, retryAfterSeconds?: number): string {
  const key = ERROR_KEYS[code] ?? "errors.generic";
  if (retryAfterSeconds !== undefined && retryAfterSeconds > 0) {
    const count = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    return i18n.t(key, { count });
  }
  return i18n.t(key);
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly retryAfterSeconds?: number;

  constructor(status: number, code: ApiErrorCode, retryAfterSeconds?: number) {
    super(localizeApiError(code, retryAfterSeconds));
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** True when the request never reached the server (offline, DNS, aborted connection). */
export function isNetworkError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 0;
}

interface ErrorBody {
  error?: {
    code?: ApiErrorCode;
    message?: string;
    retryAfterSeconds?: number;
  };
}

async function parseError(response: Response): Promise<ApiError> {
  let code: ApiErrorCode = "INTERNAL";
  let retryAfterSeconds: number | undefined;
  try {
    const body = (await response.json()) as ErrorBody;
    if (body.error?.code) code = body.error.code;
    if (typeof body.error?.retryAfterSeconds === "number") {
      retryAfterSeconds = body.error.retryAfterSeconds;
    }
  } catch {
    /* non-JSON error body — keep the generic code */
  }
  if (response.status === 401 && code === "INTERNAL") code = "AUTH_REQUIRED";
  if (response.status === 429 && code === "INTERNAL") code = "RATE_LIMITED";
  return new ApiError(response.status, code, retryAfterSeconds);
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      credentials: "same-origin",
      ...init,
      headers: { Accept: "application/json", ...init?.headers },
    });
  } catch {
    // Offline / aborted connection: the callers use status 0 to queue writes.
    throw new ApiError(0, "INTERNAL");
  }

  if (response.status === 204) return undefined as T;
  if (!response.ok) throw await parseError(response);
  if (response.status === 200 && response.headers.get("content-length") === "0") {
    return undefined as T;
  }
  try {
    return (await response.json()) as T;
  } catch {
    return undefined as T;
  }
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

function imageFileName(blob: Blob): string {
  if (blob.type === "image/png") return "scan.png";
  if (blob.type === "image/webp") return "scan.webp";
  return "scan.jpg";
}

export const api = {
  /* ---- auth + session ---- */
  session(): Promise<SessionResponse> {
    return request<SessionResponse>("/auth/session");
  },
  signUp(input: SignUpInput): Promise<AuthResponse> {
    return request<AuthResponse>("/auth/sign-up", jsonInit("POST", input));
  },
  signIn(input: SignInInput): Promise<AuthResponse> {
    return request<AuthResponse>("/auth/sign-in", jsonInit("POST", input));
  },
  signOut(): Promise<void> {
    return request<void>("/auth/sign-out", { method: "POST" });
  },
  /** Step 1 of sign-in: identify a provisioned account (never registers). */
  identify(input: IdentifyInput): Promise<IdentifyResponse> {
    return request<IdentifyResponse>("/auth/identify", jsonInit("POST", input));
  },
  /** First login for an owner-provisioned account: choose a password and sign in. */
  setPassword(input: SetPasswordInput): Promise<AuthResponse> {
    return request<AuthResponse>("/auth/set-password", jsonInit("POST", input));
  },

  /* ---- household users (owner-managed) ---- */
  users(): Promise<UsersResponse> {
    return request<UsersResponse>("/users");
  },
  addUser(input: CreateUserInput): Promise<CreateUserResponse> {
    return request<CreateUserResponse>("/users", jsonInit("POST", input));
  },
  /**
   * Owner-only removal. The API requires a literal JSON confirmation body (mirroring
   * `DELETE /api/account`): a cookie-authenticated destructive call must never be
   * triggerable by a bare link or a text/plain form.
   */
  removeUser(id: string): Promise<void> {
    return request<void>(`/users/${segment(id)}`, jsonInit("DELETE", { confirm: "DELETE" }));
  },

  /* ---- dashboard ---- */
  dashboard(): Promise<DashboardResponse> {
    return request<DashboardResponse>("/dashboard");
  },

  /* ---- systems ---- */
  systems(): Promise<SystemsResponse> {
    return request<SystemsResponse>("/systems");
  },
  system(id: string): Promise<SystemDetailResponse> {
    return request<SystemDetailResponse>(`/systems/${segment(id)}`);
  },
  createSystem(input: CreateSystemInput): Promise<SystemResponse> {
    return request<SystemResponse>("/systems", jsonInit("POST", input));
  },
  updateSystem(id: string, input: UpdateSystemInput): Promise<SystemResponse> {
    return request<SystemResponse>(`/systems/${segment(id)}`, jsonInit("PATCH", input));
  },
  deleteSystem(id: string): Promise<void> {
    return request<void>(`/systems/${segment(id)}`, { method: "DELETE" });
  },

  /* ---- crops ---- */
  crops(): Promise<CropsResponse> {
    return request<CropsResponse>("/crops");
  },
  createCrop(input: CreateCropInput): Promise<CropResponse> {
    return request<CropResponse>("/crops", jsonInit("POST", input));
  },
  updateCrop(id: string, input: UpdateCropInput): Promise<CropResponse> {
    return request<CropResponse>(`/crops/${segment(id)}`, jsonInit("PATCH", input));
  },
  deleteCrop(id: string): Promise<void> {
    return request<void>(`/crops/${segment(id)}`, { method: "DELETE" });
  },

  /* ---- batches + logs ---- */
  batches(status?: "active" | "ready" | "completed" | "all"): Promise<BatchesResponse> {
    const query = status ? `?status=${status}` : "";
    return request<BatchesResponse>(`/batches${query}`);
  },
  batch(id: string): Promise<BatchResponse> {
    return request<BatchResponse>(`/batches/${segment(id)}`);
  },
  createBatch(input: CreateBatchInput): Promise<BatchResponse> {
    return request<BatchResponse>("/batches", jsonInit("POST", input));
  },
  updateBatch(id: string, input: UpdateBatchInput): Promise<BatchResponse> {
    return request<BatchResponse>(`/batches/${segment(id)}`, jsonInit("PATCH", input));
  },
  startNursery(id: string, input: StartNurseryInput): Promise<StartNurseryResponse> {
    return request<StartNurseryResponse>(
      `/batches/${segment(id)}/start-nursery`,
      jsonInit("POST", input),
    );
  },
  cancelBatch(id: string, input: CancelBatchInput): Promise<BatchResponse> {
    return request<BatchResponse>(`/batches/${segment(id)}/cancel`, jsonInit("POST", input));
  },
  advanceStage(id: string, input: AdvanceStageInput): Promise<BatchMutationResponse> {
    return request<BatchMutationResponse>(`/batches/${segment(id)}/stage`, jsonInit("PATCH", input));
  },
  abTopUp(id: string, input: AbTopUpInput): Promise<BatchMutationResponse> {
    return request<BatchMutationResponse>(`/batches/${segment(id)}/ab-topup`, jsonInit("POST", input));
  },
  addNote(id: string, input: NoteInput): Promise<LogResponse> {
    return request<LogResponse>(`/batches/${segment(id)}/notes`, jsonInit("POST", input));
  },
  logs(id: string): Promise<LogsResponse> {
    return request<LogsResponse>(`/batches/${segment(id)}/logs`);
  },
  deleteLog(batchId: string, logId: string): Promise<void> {
    return request<void>(
      `/batches/${segment(batchId)}/logs/${segment(logId)}`,
      { method: "DELETE" },
    );
  },

  /* ---- AI scan ---- */
  aiScan(id: string, file: Blob, locale: Locale): Promise<ScanResponse> {
    const form = new FormData();
    form.append("file", file, imageFileName(file));
    form.append("locale", locale);
    return request<ScanResponse>(`/batches/${segment(id)}/ai-scan`, { method: "POST", body: form });
  },

  /* ---- push ---- */
  vapidPublicKey(): Promise<VapidKeyResponse> {
    return request<VapidKeyResponse>("/push/vapid-public-key");
  },
  subscribePush(input: SubscribeInput): Promise<SubscribeResponse> {
    return request<SubscribeResponse>("/push/subscribe", jsonInit("POST", input));
  },
  unsubscribePush(endpoint: string): Promise<void> {
    return request<void>("/push/subscribe", jsonInit("DELETE", { endpoint }));
  },
  testPush(): Promise<TestPushResponse> {
    return request<TestPushResponse>("/push/test", { method: "POST" });
  },

  /* ---- version / settings / account ---- */
  version(): Promise<VersionResponse> {
    return request<VersionResponse>("/version");
  },
  settings(): Promise<SettingsResponse> {
    return request<SettingsResponse>("/settings");
  },
  updateSettings(input: UpdateSettingsInput): Promise<SettingsResponse> {
    return request<SettingsResponse>("/settings", jsonInit("PATCH", input));
  },
  deleteAccount(confirm: "DELETE"): Promise<void> {
    return request<void>("/account", jsonInit("DELETE", { confirm }));
  },
};
