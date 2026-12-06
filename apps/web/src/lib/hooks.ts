import { QueryClient, useMutation, useQuery, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import {
  computeBatchDates,
  CROP_PRESET_BY_ID,
  newClientId,
  nextAbDueAfterTopUp,
} from "@ponica/shared";
import type {
  AbTopUpInput,
  AdvanceStageInput,
  AuthResponse,
  BatchMutationResponse,
  BatchResponse,
  BatchView,
  BatchesResponse,
  CancelBatchInput,
  CreateBatchInput,
  CreateCropInput,
  CreateSystemInput,
  CreateUserInput,
  CreateUserResponse,
  Crop,
  CropResponse,
  CropsResponse,
  DashboardResponse,
  IdentifyInput,
  IdentifyResponse,
  Locale,
  LogResponse,
  LogsResponse,
  LogType,
  LogView,
  NoteInput,
  ScanResponse,
  SessionResponse,
  SetPasswordInput,
  SettingsResponse,
  SignInInput,
  SignUpInput,
  StartNurseryInput,
  StartNurseryResponse,
  SystemDetailResponse,
  SystemResponse,
  SystemView,
  SystemsResponse,
  UpdateBatchInput,
  UpdateCropInput,
  UpdateSettingsInput,
  UpdateSystemInput,
  UsersResponse,
  VersionResponse,
} from "@ponica/shared";
import { api, ApiError, isNetworkError } from "./api";
import i18n, { getLocale } from "./i18n";
import {
  enqueueOperation,
  isOffline,
  purgeOfflineData,
  setOfflineAccount,
  type QueuedOperationInput,
} from "./offline";
import { toast } from "./toast";

/* ------------------------------------------------------------------ */
/* Query client + keys                                                 */
/* ------------------------------------------------------------------ */

export const queryKeys = {
  session: ["session"] as const,
  dashboard: ["dashboard"] as const,
  systems: ["systems"] as const,
  system: (id: string) => ["systems", id] as const,
  crops: ["crops"] as const,
  batches: (status: string) => ["batches", status] as const,
  batch: (id: string) => ["batch", id] as const,
  logs: (id: string) => ["logs", id] as const,
  version: ["version"] as const,
  settings: ["settings"] as const,
  users: ["users"] as const,
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 30 * 60_000,
      retry: (failureCount, error) => {
        if (error instanceof ApiError) {
          // Network failures and 4xx answers will not get better by retrying.
          if (error.status === 0) return false;
          if (error.status >= 400 && error.status < 500) return false;
        }
        return failureCount < 1;
      },
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
    },
    mutations: {
      retry: 0,
    },
  },
});

export function sessionQueryOptions() {
  return {
    queryKey: queryKeys.session,
    queryFn: () => api.session(),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
  } as const;
}

/* ------------------------------------------------------------------ */
/* Session cache (offline boot keeps the last authenticated session)   */
/* ------------------------------------------------------------------ */

const SESSION_CACHE_KEY = "ponica.session";
const SESSION_CACHE_VERSION = 2;
/**
 * A cached session is only an offline-boot snapshot for the PWA shell. After this long
 * without a server confirmation it is refused: an attacker with a stale device cannot
 * get an unbounded offline session, and a removed member's cache expires on its own.
 */
export const SESSION_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

interface CachedSessionEnvelope {
  version: number;
  cachedAt: number;
  session: SessionResponse;
}

function clearSessionSnapshot(): void {
  try {
    window.localStorage.removeItem(SESSION_CACHE_KEY);
  } catch {
    /* storage unavailable — nothing persisted */
  }
  setOfflineAccount(null);
}

/** Persist the last authenticated session + its account binding for offline boot. */
export function cacheSession(session: SessionResponse | null): void {
  try {
    if (session?.authenticated && session.user) {
      const envelope: CachedSessionEnvelope = {
        version: SESSION_CACHE_VERSION,
        cachedAt: Date.now(),
        session,
      };
      window.localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(envelope));
      setOfflineAccount(session.user.id);
    } else {
      clearSessionSnapshot();
    }
  } catch {
    /* storage unavailable — the in-memory query cache still works */
  }
}

/** True when a session snapshot exists (used to purge right after a server rejection). */
export function hasCachedSession(): boolean {
  try {
    return window.localStorage.getItem(SESSION_CACHE_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Read the offline-boot session snapshot. Returns null for legacy (unversioned) entries,
 * for anonymous snapshots and for anything older than `SESSION_CACHE_MAX_AGE_MS`; a stale
 * entry is deleted rather than upgraded, because "last signed in" is not proof of anything.
 */
export function readCachedSession(now = Date.now()): SessionResponse | null {
  try {
    const raw = window.localStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSessionEnvelope>;
    const session = parsed.session;
    const cachedAt = parsed.cachedAt;
    const fresh =
      parsed.version === SESSION_CACHE_VERSION &&
      typeof cachedAt === "number" &&
      Number.isFinite(cachedAt) &&
      now - cachedAt >= 0 &&
      now - cachedAt <= SESSION_CACHE_MAX_AGE_MS;
    if (!fresh || !session?.authenticated || !session.user) {
      clearSessionSnapshot();
      return null;
    }
    setOfflineAccount(session.user.id);
    return session;
  } catch {
    clearSessionSnapshot();
    return null;
  }
}

/**
 * Sign-out / account deletion / authoritative 401 purge: drop the cached session, the
 * in-memory query cache, the service-worker runtime caches and the IndexedDB write queue
 * so nothing account-scoped survives the session.
 */
export async function purgeSessionAndOfflineData(): Promise<void> {
  clearSessionSnapshot();
  try {
    queryClient.clear();
  } catch {
    /* the query client may be mid-teardown during a full navigation */
  }
  try {
    await purgeOfflineData();
  } catch {
    /* best-effort: the localStorage session is already gone */
  }
}

function applySession(session: SessionResponse): void {
  queryClient.setQueryData(queryKeys.session, session);
  cacheSession(session);
}

function applySettings(settings: SessionResponse["settings"]): void {
  if (!settings) return;
  const current = queryClient.getQueryData<SessionResponse>(queryKeys.session);
  if (current) {
    applySession({ ...current, settings });
  }
}

/* ------------------------------------------------------------------ */
/* Invalidation map + toast helpers                                    */
/* ------------------------------------------------------------------ */

function invalidateDashboard(): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
}

function invalidateSystems(): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.systems });
}

function invalidateCrops(): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.crops });
}

function invalidateBatches(): void {
  void queryClient.invalidateQueries({ queryKey: ["batches"] });
}

function invalidateUsers(): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.users });
}

function invalidateBatch(batchId: string): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.batch(batchId) });
  void queryClient.invalidateQueries({ queryKey: queryKeys.logs(batchId) });
}

function invalidateBatchWrites(batchId: string): void {
  invalidateDashboard();
  invalidateBatches();
  invalidateBatch(batchId);
  invalidateSystems();
}

/** Optional per-hook behaviour switches (used by pages that render inline errors). */
export interface HookOptions {
  suppressErrorToast?: boolean;
  suppressOfflineToast?: boolean;
  meta?: {
    suppressErrorToast?: boolean;
    suppressOfflineToast?: boolean;
  };
}

interface ResolvedHookOptions {
  suppressErrorToast: boolean;
  suppressOfflineToast: boolean;
}

function resolveOptions(options?: HookOptions): ResolvedHookOptions {
  return {
    suppressErrorToast: options?.suppressErrorToast ?? options?.meta?.suppressErrorToast ?? false,
    suppressOfflineToast: options?.suppressOfflineToast ?? options?.meta?.suppressOfflineToast ?? false,
  };
}

function notifyError(error: unknown, suppress: boolean): void {
  if (suppress) return;
  toast.error(error instanceof ApiError ? error.message : i18n.t("errors.generic"));
}

function notifySavedOnDevice(suppress: boolean): void {
  if (suppress) return;
  toast.info(i18n.t("pwa.savedOnDevice"));
}

/* ------------------------------------------------------------------ */
/* Optimistic cache helpers for offline replay                          */
/* ------------------------------------------------------------------ */

function cachedSession(): SessionResponse | undefined {
  return queryClient.getQueryData<SessionResponse>(queryKeys.session);
}

function cachedCrops(): Crop[] {
  return queryClient.getQueryData<CropsResponse>(queryKeys.crops)?.crops ?? [];
}

function cachedSystems(): SystemView[] {
  return queryClient.getQueryData<SystemsResponse>(queryKeys.systems)?.systems ?? [];
}

function fallbackCrop(id: string): Crop {
  const cached = cachedCrops().find((crop) => crop.id === id);
  if (cached) return cached;
  const preset = CROP_PRESET_BY_ID[id];
  if (preset) {
    return {
      id: preset.id,
      userId: null,
      nameEn: preset.nameEn,
      nameMs: preset.nameMs,
      isPreset: true,
      germinationDays: preset.germinationDays,
      seedlingDays: preset.seedlingDays,
      vegetativeDays: preset.vegetativeDays,
      abIntervalDays: preset.abIntervalDays,
      notesEn: preset.notesEn,
      notesMs: preset.notesMs,
      tone: preset.tone,
    };
  }
  return {
    id,
    userId: null,
    nameEn: id,
    nameMs: id,
    isPreset: false,
    germinationDays: 0,
    seedlingDays: 1,
    vegetativeDays: 1,
    abIntervalDays: 7,
    notesEn: null,
    notesMs: null,
    tone: "slate",
  };
}

function fallbackSystem(id: string): SystemView {
  const cached = cachedSystems().find((system) => system.id === id);
  if (cached) return cached;
  return {
    id,
    userId: "",
    name: id,
    method: "kratky",
    totalSlots: 1,
    defaultAbIntervalDays: 7,
    createdAt: Date.now(),
    slotsUsed: 0,
    activeBatchCount: 0,
    nextDueAt: null,
  };
}

function findCachedBatch(batchId: string): BatchView | null {
  const direct = queryClient.getQueryData<BatchResponse>(queryKeys.batch(batchId));
  if (direct?.batch) return direct.batch;
  const lists = queryClient.getQueriesData<BatchesResponse>({ queryKey: ["batches"] });
  for (const [, data] of lists) {
    const found = data?.batches.find((batch) => batch.id === batchId);
    if (found) return found;
  }
  return null;
}

function makeLog(batchId: string, logType: LogType, note: string | null, id: string): LogView {
  return {
    id,
    batchId,
    userId: cachedSession()?.user?.id ?? "",
    logType,
    note,
    photoR2Key: null,
    aiHealthStatus: null,
    aiRawJson: null,
    createdAt: Date.now(),
    photoUrl: null,
  };
}

function applyOptimisticBatch(batch: BatchView, log: LogView | null): void {
  queryClient.setQueryData<BatchResponse>(queryKeys.batch(batch.id), (current) =>
    current ? { ...current, batch } : { batch },
  );
  queryClient.setQueriesData<BatchesResponse>({ queryKey: ["batches"] }, (current) =>
    current
      ? { ...current, batches: current.batches.map((entry) => (entry.id === batch.id ? batch : entry)) }
      : current,
  );
  queryClient.setQueryData<DashboardResponse>(queryKeys.dashboard, (current) => {
    if (!current) return current;
    const batches = current.batches.map((entry) => (entry.id === batch.id ? batch : entry));
    const systems = current.systems.map((system) =>
      system.id === batch.systemId
        ? {
            ...system,
            activeBatchCount: batches.filter(
              (entry) => entry.systemId === system.id && entry.status === "active",
            ).length,
            slotsUsed: batches
              .filter((entry) => entry.systemId === system.id && entry.status === "active")
              .reduce((sum, entry) => sum + entry.slotsUsed, 0),
          }
        : system,
    );
    return { ...current, batches, systems };
  });
  if (log) {
    queryClient.setQueryData<LogsResponse>(queryKeys.logs(batch.id), (current) =>
      current ? { ...current, logs: [log, ...current.logs] } : { logs: [log] },
    );
  }
}

function enqueueLogOperation(operation: QueuedOperationInput): Promise<void> {
  const accountId = cachedSession()?.user?.id;
  if (!accountId) {
    // The shell only renders while authenticated; refusing here is safer than queueing a
    // write that has no owner and could later replay under a different account.
    return Promise.reject(new Error(i18n.t("errors.authRequired")));
  }
  return enqueueOperation(operation, accountId).then(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Queries                                                             */
/* ------------------------------------------------------------------ */

export function useSession(): UseQueryResult<SessionResponse, ApiError> {
  return useQuery(sessionQueryOptions());
}

export function useDashboard(): UseQueryResult<DashboardResponse, ApiError> {
  return useQuery({ queryKey: queryKeys.dashboard, queryFn: () => api.dashboard() });
}

export function useSystems(): UseQueryResult<SystemsResponse, ApiError> {
  return useQuery({ queryKey: queryKeys.systems, queryFn: () => api.systems() });
}

export function useSystem(id: string): UseQueryResult<SystemDetailResponse, ApiError> {
  return useQuery({
    queryKey: queryKeys.system(id),
    queryFn: () => api.system(id),
    enabled: Boolean(id),
  });
}

export function useCrops(): UseQueryResult<CropsResponse, ApiError> {
  return useQuery({ queryKey: queryKeys.crops, queryFn: () => api.crops() });
}

export function useBatches(
  status: "active" | "ready" | "completed" | "all" = "all",
): UseQueryResult<BatchesResponse, ApiError> {
  return useQuery({
    queryKey: queryKeys.batches(status),
    queryFn: () => api.batches(status),
  });
}

export function useBatch(id: string): UseQueryResult<BatchResponse, ApiError> {
  return useQuery({
    queryKey: queryKeys.batch(id),
    queryFn: () => api.batch(id),
    enabled: Boolean(id),
  });
}

export function useLogs(id: string): UseQueryResult<LogsResponse, ApiError> {
  return useQuery({
    queryKey: queryKeys.logs(id),
    queryFn: () => api.logs(id),
    enabled: Boolean(id),
  });
}

export function useVersion(): UseQueryResult<VersionResponse, ApiError> {
  return useQuery({
    queryKey: queryKeys.version,
    queryFn: () => api.version(),
    staleTime: 60 * 60_000,
    retry: 1,
  });
}

/** Owner-only household member list. */
export function useUsers(enabled = true): UseQueryResult<UsersResponse, ApiError> {
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: () => api.users(),
    enabled,
    staleTime: 15_000,
  });
}

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

export function useSignIn(): UseMutationResult<AuthResponse, ApiError, SignInInput> {
  return useMutation({
    mutationFn: (input: SignInInput) => api.signIn(input),
    onSuccess: (data) => {
      applySession({
        authenticated: true,
        user: data.user,
        settings: data.settings,
        hasUsers: true,
      });
      invalidateDashboard();
      invalidateSystems();
      invalidateCrops();
      invalidateBatches();
    },
  });
}

export function useSignUp(): UseMutationResult<AuthResponse, ApiError, SignUpInput> {
  return useMutation({
    mutationFn: (input: SignUpInput) => api.signUp(input),
    onSuccess: (data) => {
      applySession({
        authenticated: true,
        user: data.user,
        settings: data.settings,
        hasUsers: true,
      });
      invalidateDashboard();
      invalidateSystems();
      invalidateCrops();
      invalidateBatches();
    },
  });
}

/** Login step 1 — identify a provisioned account. Errors are handled inline by the screen. */
export function useIdentify(): UseMutationResult<IdentifyResponse, ApiError, IdentifyInput> {
  return useMutation({
    mutationFn: (input: IdentifyInput) => api.identify(input),
  });
}

/** First login — set the password on an owner-provisioned account, then sign in. */
export function useSetPassword(): UseMutationResult<AuthResponse, ApiError, SetPasswordInput> {
  return useMutation({
    mutationFn: (input: SetPasswordInput) => api.setPassword(input),
    onSuccess: (data) => {
      applySession({
        authenticated: true,
        user: data.user,
        settings: data.settings,
        hasUsers: true,
      });
      invalidateDashboard();
      invalidateSystems();
      invalidateCrops();
      invalidateBatches();
      invalidateUsers();
    },
  });
}

/** Owner-only: provision a household member (they choose their password on first login). */
export function useAddUser(
  options?: HookOptions,
): UseMutationResult<CreateUserResponse, ApiError, CreateUserInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: (input: CreateUserInput) => api.addUser(input),
    onSuccess: () => invalidateUsers(),
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

/** Owner-only: remove a household member account. */
export function useRemoveUser(
  options?: HookOptions,
): UseMutationResult<void, ApiError, string> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: (id: string) => api.removeUser(id),
    onSuccess: () => invalidateUsers(),
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useSignOut(): UseMutationResult<void, ApiError, void> {
  return useMutation({
    mutationFn: () => api.signOut(),
    onSuccess: () => {
      // Leave with a full navigation: no still-mounted query can refetch with the dead
      // session (which would log a console 401). Purge every account-scoped artifact —
      // cached session, service-worker API snapshots and the pending offline queue —
      // before landing on /masuk so the next account starts from a clean device.
      void (async () => {
        await purgeSessionAndOfflineData();
        window.location.replace("/masuk");
      })();
    },
    onError: (error) => notifyError(error, false),
  });
}

export function useDeleteAccount(): UseMutationResult<void, ApiError, void> {
  return useMutation({
    mutationFn: () => api.deleteAccount("DELETE"),
    onSuccess: async () => {
      // The account row is gone. Purge before the session query flips to the anonymous
      // state: otherwise a stale authenticated shell (or cached member data) could
      // survive the deletion. `api.session()` is public, so this never 401s.
      await purgeSessionAndOfflineData();
      try {
        applySession(await api.session());
      } catch {
        applySession({ authenticated: false, user: null, settings: null, hasUsers: true });
      }
      window.location.replace("/masuk");
    },
    onError: (error) => notifyError(error, false),
  });
}

/* ------------------------------------------------------------------ */
/* Systems                                                             */
/* ------------------------------------------------------------------ */

export function useCreateSystem(
  options?: HookOptions,
): UseMutationResult<SystemResponse, ApiError, CreateSystemInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: (input: CreateSystemInput) => api.createSystem(input),
    onSuccess: () => {
      invalidateSystems();
      invalidateDashboard();
      invalidateBatches();
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useUpdateSystem(
  options?: HookOptions,
): UseMutationResult<SystemResponse, ApiError, { id: string } & UpdateSystemInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & UpdateSystemInput) => api.updateSystem(id, input),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.system(data.system.id) });
      invalidateSystems();
      invalidateDashboard();
      invalidateBatches();
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useDeleteSystem(
  options?: HookOptions,
): UseMutationResult<void, ApiError, { id: string }> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: ({ id }: { id: string }) => api.deleteSystem(id),
    onSuccess: () => {
      invalidateSystems();
      invalidateDashboard();
      invalidateBatches();
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

/* ------------------------------------------------------------------ */
/* Crops                                                               */
/* ------------------------------------------------------------------ */

export function useCreateCrop(
  options?: HookOptions,
): UseMutationResult<CropResponse, ApiError, CreateCropInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: (input: CreateCropInput) => api.createCrop(input),
    onSuccess: () => {
      invalidateCrops();
      invalidateBatches();
      invalidateDashboard();
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useUpdateCrop(
  options?: HookOptions,
): UseMutationResult<CropResponse, ApiError, { id: string } & UpdateCropInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & UpdateCropInput) => api.updateCrop(id, input),
    onSuccess: () => {
      invalidateCrops();
      invalidateBatches();
      invalidateDashboard();
      void queryClient.invalidateQueries({ queryKey: ["batch"] });
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useDeleteCrop(
  options?: HookOptions,
): UseMutationResult<void, ApiError, { id: string }> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: ({ id }: { id: string }) => api.deleteCrop(id),
    onSuccess: () => {
      invalidateCrops();
      invalidateBatches();
      invalidateDashboard();
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

/* ------------------------------------------------------------------ */
/* Batches                                                             */
/* ------------------------------------------------------------------ */

function buildOptimisticBatch(input: CreateBatchInput): BatchView {
  const crop = fallbackCrop(input.cropId);
  const system = fallbackSystem(input.systemId);
  const nextCrop = input.nextCropId ? fallbackCrop(input.nextCropId) : null;
  const dates = computeBatchDates({
    startedAt: input.startedAt ?? Date.now(),
    crop,
    nextCrop,
    abIntervalDays: system.defaultAbIntervalDays,
  });
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    userId: cachedSession()?.user?.id ?? "",
    systemId: system.id,
    cropId: crop.id,
    nextCropId: nextCrop?.id ?? null,
    slotsUsed: input.slotsUsed,
    stage: "germination",
    startedAt: dates.startedAt,
    transplantedAt: null,
    stageChangedAt: dates.startedAt,
    expectedHarvestAt: dates.expectedHarvestAt,
    nextGerminateAt: dates.nextGerminateAt,
    nextAbDueAt: dates.nextAbDueAt,
    parentBatchId: null,
    status: "active",
    createdAt: now,
    crop,
    system: {
      id: system.id,
      name: system.name,
      method: system.method,
      totalSlots: system.totalSlots,
    },
    nextCrop,
    childBatchId: null,
    parentCrop: null,
  };
}

function mergeBatchesList(current: BatchesResponse | undefined, batch: BatchView): BatchesResponse {
  if (!current) return { batches: [batch] };
  const existing = current.batches.some((entry) => entry.id === batch.id);
  return {
    ...current,
    batches: existing
      ? current.batches.map((entry) => (entry.id === batch.id ? batch : entry))
      : [batch, ...current.batches],
  };
}

export function useCreateBatch(
  options?: HookOptions,
): UseMutationResult<BatchResponse, ApiError, CreateBatchInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: async (input: CreateBatchInput) => {
      if (isOffline()) {
        await enqueueLogOperation({ kind: "createBatch", input });
        notifySavedOnDevice(resolved.suppressOfflineToast);
        const batch = buildOptimisticBatch(input);
        applyOptimisticBatch(batch, null);
        return { batch };
      }
      try {
        return await api.createBatch(input);
      } catch (error) {
        if (!isNetworkError(error)) throw error;
        await enqueueLogOperation({ kind: "createBatch", input });
        notifySavedOnDevice(resolved.suppressOfflineToast);
        const batch = buildOptimisticBatch(input);
        applyOptimisticBatch(batch, null);
        return { batch };
      }
    },
    onSuccess: (data, input) => {
      queryClient.setQueryData<BatchResponse>(queryKeys.batch(data.batch.id), data);
      queryClient.setQueriesData<BatchesResponse>({ queryKey: ["batches"] }, (current) =>
        current ? mergeBatchesList(current, data.batch) : current,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.system(input.systemId) });
      invalidateBatchWrites(data.batch.id);
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useUpdateBatch(
  options?: HookOptions,
): UseMutationResult<BatchResponse, ApiError, { batchId: string } & UpdateBatchInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: ({ batchId, ...input }: { batchId: string } & UpdateBatchInput) =>
      api.updateBatch(batchId, input),
    onSuccess: (data) => {
      applyOptimisticBatch(data.batch, null);
      invalidateBatchWrites(data.batch.id);
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useStartNursery(
  options?: HookOptions,
): UseMutationResult<StartNurseryResponse, ApiError, { batchId: string } & StartNurseryInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: ({ batchId, ...input }: { batchId: string } & StartNurseryInput) =>
      api.startNursery(batchId, input),
    onSuccess: (data) => {
      toast.success(i18n.t("success.nurseryStarted"));
      queryClient.setQueryData<BatchResponse>(queryKeys.batch(data.batch.id), { batch: data.batch });
      queryClient.setQueryData<BatchResponse>(queryKeys.batch(data.parent.id), { batch: data.parent });
      invalidateBatchWrites(data.parent.id);
      invalidateBatch(data.batch.id);
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useCancelBatch(
  options?: HookOptions,
): UseMutationResult<BatchResponse, ApiError, { batchId: string } & CancelBatchInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: ({ batchId, ...input }: { batchId: string } & CancelBatchInput) =>
      api.cancelBatch(batchId, input),
    onSuccess: (data) => {
      applyOptimisticBatch(data.batch, null);
      invalidateBatchWrites(data.batch.id);
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

function missingBatch(batchId: string, stage: BatchView["stage"]): BatchView {
  const now = Date.now();
  return {
    id: batchId,
    userId: cachedSession()?.user?.id ?? "",
    systemId: "",
    cropId: "",
    nextCropId: null,
    slotsUsed: 1,
    stage,
    startedAt: now,
    transplantedAt: null,
    stageChangedAt: now,
    expectedHarvestAt: now,
    nextGerminateAt: null,
    nextAbDueAt: null,
    parentBatchId: null,
    status: stage === "harvested" ? "completed" : "active",
    createdAt: now,
    crop: fallbackCrop(""),
    system: { id: "", name: "", method: "kratky", totalSlots: 1 },
    nextCrop: null,
    childBatchId: null,
    parentCrop: null,
  };
}

function optimisticStageMutation(
  batchId: string,
  input: AdvanceStageInput,
): BatchMutationResponse {
  const clientId = input.clientId ?? crypto.randomUUID();
  const current = findCachedBatch(batchId);
  const log = makeLog(batchId, input.stage === "harvested" ? "harvest" : "stage_change", null, clientId);
  if (!current) {
    return { batch: missingBatch(batchId, input.stage), log };
  }
  const batch: BatchView = {
    ...current,
    stage: input.stage,
    stageChangedAt: log.createdAt,
    status: input.stage === "harvested" ? "completed" : current.status,
  };
  return { batch, log };
}

export function useAdvanceStage(
  options?: HookOptions,
): UseMutationResult<BatchMutationResponse, ApiError, { batchId: string } & AdvanceStageInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: async ({ batchId, ...raw }: { batchId: string } & AdvanceStageInput) => {
      const input: AdvanceStageInput = { ...raw, clientId: raw.clientId ?? newClientId() };
      if (isOffline()) {
        await enqueueLogOperation({ kind: "advanceStage", batchId, input });
        notifySavedOnDevice(resolved.suppressOfflineToast);
        const optimistic = optimisticStageMutation(batchId, input);
        applyOptimisticBatch(optimistic.batch, optimistic.log);
        return optimistic;
      }
      try {
        return await api.advanceStage(batchId, input);
      } catch (error) {
        if (!isNetworkError(error)) throw error;
        await enqueueLogOperation({ kind: "advanceStage", batchId, input });
        notifySavedOnDevice(resolved.suppressOfflineToast);
        const optimistic = optimisticStageMutation(batchId, input);
        applyOptimisticBatch(optimistic.batch, optimistic.log);
        return optimistic;
      }
    },
    onSuccess: (data) => {
      applyOptimisticBatch(data.batch, data.log);
      invalidateBatchWrites(data.batch.id);
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

function optimisticAbTopUp(batchId: string, input: AbTopUpInput): BatchMutationResponse {
  const clientId = input.clientId ?? crypto.randomUUID();
  const current = findCachedBatch(batchId);
  const log = makeLog(batchId, "ab_topup", input.note ?? null, clientId);
  if (!current) {
    return { batch: missingBatch(batchId, "germination"), log };
  }
  const crop = fallbackCrop(current.cropId);
  const batch: BatchView = {
    ...current,
    nextAbDueAt: nextAbDueAfterTopUp(Date.now(), crop.abIntervalDays),
  };
  return { batch, log };
}

export function useAbTopUp(
  options?: HookOptions,
): UseMutationResult<BatchMutationResponse, ApiError, { batchId: string } & AbTopUpInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: async ({ batchId, ...raw }: { batchId: string } & AbTopUpInput) => {
      const input: AbTopUpInput = { ...raw, clientId: raw.clientId ?? newClientId() };
      if (isOffline()) {
        await enqueueLogOperation({ kind: "abTopUp", batchId, input });
        notifySavedOnDevice(resolved.suppressOfflineToast);
        const optimistic = optimisticAbTopUp(batchId, input);
        applyOptimisticBatch(optimistic.batch, optimistic.log);
        return optimistic;
      }
      try {
        return await api.abTopUp(batchId, input);
      } catch (error) {
        if (!isNetworkError(error)) throw error;
        await enqueueLogOperation({ kind: "abTopUp", batchId, input });
        notifySavedOnDevice(resolved.suppressOfflineToast);
        const optimistic = optimisticAbTopUp(batchId, input);
        applyOptimisticBatch(optimistic.batch, optimistic.log);
        return optimistic;
      }
    },
    onSuccess: (data) => {
      applyOptimisticBatch(data.batch, data.log);
      invalidateBatchWrites(data.batch.id);
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useAddNote(
  options?: HookOptions,
): UseMutationResult<LogResponse, ApiError, { batchId: string } & NoteInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: async ({ batchId, ...raw }: { batchId: string } & NoteInput) => {
      const input: NoteInput = { ...raw, clientId: raw.clientId ?? newClientId() };
      const optimisticLog = makeLog(batchId, "note", input.note, input.clientId ?? crypto.randomUUID());
      const append = () => {
        queryClient.setQueryData<LogsResponse>(queryKeys.logs(batchId), (current) =>
          current ? { ...current, logs: [optimisticLog, ...current.logs] } : { logs: [optimisticLog] },
        );
      };
      if (isOffline()) {
        await enqueueLogOperation({ kind: "addNote", batchId, input });
        notifySavedOnDevice(resolved.suppressOfflineToast);
        append();
        return { log: optimisticLog };
      }
      try {
        return await api.addNote(batchId, input);
      } catch (error) {
        if (!isNetworkError(error)) throw error;
        await enqueueLogOperation({ kind: "addNote", batchId, input });
        notifySavedOnDevice(resolved.suppressOfflineToast);
        append();
        return { log: optimisticLog };
      }
    },
    onSuccess: (data) => {
      invalidateBatch(data.log.batchId);
      invalidateDashboard();
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

/**
 * Delete one log entry. Deleting is log-only: the API never rewrites batch stage/dates,
 * so invalidating the batch + logs is enough (and the dashboard activity list changes).
 * Offline deletes are not queued — the mutation fails with the normal network error.
 */
export function useDeleteLog(
  batchId: string,
  options?: HookOptions,
): UseMutationResult<void, ApiError, string> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: (logId: string) => api.deleteLog(batchId, logId),
    onSuccess: () => {
      invalidateBatch(batchId);
      invalidateDashboard();
      invalidateBatches();
      toast.success(i18n.t("batch:log.deleted"));
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

export function useAiScan(
  options?: HookOptions,
): UseMutationResult<ScanResponse, ApiError, { batchId: string; file: Blob }> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: ({ batchId, file }: { batchId: string; file: Blob }) =>
      api.aiScan(batchId, file, getLocale() satisfies Locale),
    onSuccess: (data, variables) => {
      invalidateBatch(variables.batchId);
      invalidateDashboard();
      invalidateBatches();
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export function useUpdateSettings(
  options?: HookOptions,
): UseMutationResult<SettingsResponse, ApiError, UpdateSettingsInput> {
  const resolved = resolveOptions(options);
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) => api.updateSettings(input),
    onSuccess: (data) => {
      applySettings(data.settings);
      queryClient.setQueryData(queryKeys.settings, data);
    },
    onError: (error) => notifyError(error, resolved.suppressErrorToast),
  });
}
