import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadUserSettings } from "../db/config.js";
import { getDb } from "../db/context.js";
import { insertLogIfAbsent, loadBatchRow } from "../db/queries.js";
import type { BatchLogRow, BatchRow } from "../db/schema.js";
import type { AppEnv, AuthUser } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { runAiScan, type AiScanOutcome } from "../services/workers-ai.js";
import { aiRoutes } from "./ai.js";

vi.mock("../db/config.js", () => ({ loadUserSettings: vi.fn() }));
vi.mock("../db/context.js", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("../db/queries.js", () => ({
  insertLogIfAbsent: vi.fn(),
  loadBatchRow: vi.fn(),
}));
vi.mock("../services/rate-limit.js", () => ({
  enforceRateLimit: vi.fn(async () => {}),
  AI_SCAN_RATE_LIMIT: { limit: 30, windowSeconds: 5 * 60 },
}));
vi.mock("../services/workers-ai.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/workers-ai.js")>();
  return { ...actual, runAiScan: vi.fn() };
});

const NOW = Date.UTC(2027, 2, 3, 5, 0, 0);
const USER: AuthUser = {
  id: "user-1",
  email: "user@ponica.test",
  name: null,
  isOwner: true,
  status: "active",
  createdAt: 0,
};

const BATCH: BatchRow = {
  id: "batch-1",
  userId: "user-1",
  systemId: "system-1",
  cropId: "crop-1",
  nextCropId: null,
  slotsUsed: 1,
  stage: "vegetative",
  status: "active",
  startedAt: 0,
  transplantedAt: null,
  stageChangedAt: 0,
  expectedHarvestAt: 1_000,
  nextGerminateAt: null,
  nextAbDueAt: null,
  parentBatchId: null,
  createdAt: 0,
  updatedAt: 0,
};

const LOG_ROW: BatchLogRow = {
  id: "log-1",
  batchId: "batch-1",
  userId: "user-1",
  logType: "ai_scan",
  note: null,
  photoR2Key: "photos/user-1/batch-1/photo.png",
  aiHealthStatus: "healthy",
  aiRawJson: "{}",
  amountMl: null,
  createdAt: NOW,
};

const OUTCOME: AiScanOutcome = {
  result: {
    health_status: "healthy",
    estimated_stage: "vegetative",
    issues_detected: [],
    recommended_action: "Keep the water level steady.",
    summary: "Healthy plant.",
  },
  engine: "mock",
  rawJson: "{}",
  suggestedStage: null,
};

// Minimal PNG signature; sniffImageType only inspects the leading magic bytes.
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

class FakePhotos {
  puts: string[] = [];
  deletes: string[] = [];
  events: string[];

  constructor(events: string[]) {
    this.events = events;
  }

  async put(key: string): Promise<void> {
    this.puts.push(key);
    this.events.push("put");
  }

  async delete(key: string): Promise<void> {
    this.deletes.push(key);
    this.events.push("delete");
  }
}

function scanForm(options: { bytes?: Uint8Array; type?: string; locale?: string } = {}): FormData {
  const form = new FormData();
  const bytes = options.bytes ?? PNG_BYTES;
  form.append("file", new File([bytes], "plant.png", { type: options.type ?? "image/png" }));
  if (options.locale) form.append("locale", options.locale);
  return form;
}

function mountedApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("now", NOW);
    c.set("user", USER);
    c.set("dataUserId", USER.id);
    await next();
  });
  app.route("/api/batches", aiRoutes);
  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json({ error: { code: error.code, message: error.message } }, error.status as 400);
    }
    return c.json({ error: { code: "INTERNAL", message: "Something went wrong." } }, 500);
  });
  return app;
}

function envFor(photos: FakePhotos, extra: Partial<AppEnv["Bindings"]> = {}): AppEnv["Bindings"] {
  return {
    DB: {} as D1Database,
    PHOTOS: photos as unknown as R2Bucket,
    KV: {} as KVNamespace,
    ASSETS: {} as Fetcher,
    AI: {} as Ai,
    APP_VERSION: "1.0.0",
    AI_VISION_MODEL: "@cf/test/model",
    UPSTREAM_REPO: "owner/repo",
    ...extra,
  } as AppEnv["Bindings"];
}

function scanRequest(form: FormData, photos: FakePhotos, extra: Partial<AppEnv["Bindings"]> = {}) {
  return mountedApp().request(
    "https://ponica.test/api/batches/batch-1/ai-scan",
    { method: "POST", body: form },
    envFor(photos, extra),
  );
}

beforeEach(() => {
  vi.mocked(loadBatchRow).mockReset().mockResolvedValue(BATCH);
  vi.mocked(insertLogIfAbsent).mockReset().mockResolvedValue({ row: LOG_ROW, inserted: true });
  vi.mocked(runAiScan).mockReset().mockResolvedValue(OUTCOME);
  vi.mocked(enforceRateLimit).mockReset().mockResolvedValue(undefined);
  vi.mocked(loadUserSettings).mockReset().mockResolvedValue({
    language: "ms",
    theme: "system",
    pushGerminate: true,
    pushAb: true,
    pushHarvest: true,
  });
  vi.mocked(getDb).mockReturnValue({} as never);
});

describe("POST /api/batches/:id/ai-scan", () => {
  it("runs inference, then stores the photo, then writes the log", async () => {
    const events: string[] = [];
    const photos = new FakePhotos(events);
    vi.mocked(runAiScan).mockImplementation(async () => {
      events.push("infer");
      return OUTCOME;
    });
    vi.mocked(insertLogIfAbsent).mockImplementation(async () => {
      events.push("log");
      return { row: LOG_ROW, inserted: true };
    });

    const response = await scanRequest(scanForm(), photos);

    expect(response.status).toBe(200);
    const body = (await response.json()) as { log: { id: string }; engine: string };
    expect(body.log.id).toBe("log-1");
    expect(events).toEqual(["infer", "put", "log"]);
    expect(photos.puts).toHaveLength(1);
    expect(photos.puts[0]).toMatch(/^photos\/user-1\/batch-1\//);
    expect(insertLogIfAbsent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ batchId: "batch-1", userId: "user-1", logType: "ai_scan" }),
    );
    expect(enforceRateLimit).toHaveBeenCalledWith(
      expect.anything(),
      { scope: "ai-scan", ip: USER.id },
      expect.objectContaining({ limit: 30 }),
      NOW,
    );
  });

  it("writes no R2 object when the inference fails", async () => {
    const events: string[] = [];
    const photos = new FakePhotos(events);
    vi.mocked(runAiScan).mockRejectedValue(
      new ApiError("AI_UNAVAILABLE", "The AI scan service is unavailable right now.", 503),
    );

    const response = await scanRequest(scanForm(), photos);

    expect(response.status).toBe(503);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("AI_UNAVAILABLE");
    // Inference never succeeded, so nothing was written to R2.
    expect(events).toEqual([]);
    expect(photos.puts).toHaveLength(0);
    expect(insertLogIfAbsent).not.toHaveBeenCalled();
  });

  it("deletes the photo object when the log insert fails (no orphan object)", async () => {
    const events: string[] = [];
    const photos = new FakePhotos(events);
    vi.mocked(insertLogIfAbsent).mockRejectedValue(new Error("D1 write failed"));

    const response = await scanRequest(scanForm(), photos);

    expect(response.status).toBe(500);
    expect(photos.puts).toHaveLength(1);
    // The object was stored, the log insert failed, and the cleanup deleted that object.
    expect(photos.deletes).toEqual(photos.puts);
    expect(events).toEqual(["put", "delete"]);
  });

  it("rate limits per account before parsing the upload", async () => {
    const events: string[] = [];
    const photos = new FakePhotos(events);
    vi.mocked(enforceRateLimit).mockRejectedValue(
      new ApiError("RATE_LIMITED", "Too many attempts. Try again later.", 429, 60),
    );

    // Invalid body: if the limit ran after parsing this would be a 400 instead of a 429.
    const response = await mountedApp().request(
      "https://ponica.test/api/batches/batch-1/ai-scan",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nope: true }),
      },
      envFor(photos),
    );

    expect(response.status).toBe(429);
    expect(runAiScan).not.toHaveBeenCalled();
    expect(photos.puts).toHaveLength(0);
  });

  it("keeps the magic-byte validation and never infers for a non-image", async () => {
    const events: string[] = [];
    const photos = new FakePhotos(events);
    const form = scanForm({ bytes: new TextEncoder().encode("not an image") });

    const response = await scanRequest(form, photos);

    expect(response.status).toBe(415);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNSUPPORTED_IMAGE");
    expect(events).toEqual([]);
    expect(runAiScan).not.toHaveBeenCalled();
    expect(photos.puts).toHaveLength(0);
  });

  it("keeps the declared MIME check", async () => {
    const events: string[] = [];
    const photos = new FakePhotos(events);
    const response = await scanRequest(scanForm({ type: "text/plain" }), photos);
    expect(response.status).toBe(415);
    expect(runAiScan).not.toHaveBeenCalled();
  });

  it("honours DEV_MOCK_AI for local scans", async () => {
    const events: string[] = [];
    const photos = new FakePhotos(events);
    const response = await scanRequest(scanForm(), photos, { DEV_MOCK_AI: "1" });
    expect(response.status).toBe(200);
    expect(runAiScan).toHaveBeenCalledWith(expect.objectContaining({ mock: true }));
  });
});
