import { isMockAiEnabled, runAiScan } from "../services/workers-ai.js";
import type { Locale, ScanResponse, Stage } from "@ponica/shared";
import { Hono } from "hono";
import { getDb } from "../db/context.js";
import { loadUserSettings } from "../db/config.js";
import { toLogView } from "../db/mappers.js";
import { insertLogIfAbsent, loadBatchRow } from "../db/queries.js";
import type { AppEnv } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { nowOf, requireDataUserId, requireUser } from "../lib/http.js";
import {
  MAX_SCAN_IMAGE_BYTES,
  buildPhotoKey,
  extensionForImageMime,
  isAllowedImageMime,
  sniffImageType,
} from "../lib/image.js";
import { AI_SCAN_RATE_LIMIT, enforceRateLimit } from "../services/rate-limit.js";

/**
 * AI photo scan (technical spec §6.4, api-contract "AI photo scan"):
 * validate multipart upload -> magic-byte check -> Workers AI -> R2 put -> shared
 * `parseAiScanResult` -> `ai_scan` log. Never fabricates a diagnosis: any unparseable
 * model output is a 503 with no log row.
 *
 * Hardening: scans are rate-limited per account before the (expensive) multipart parse,
 * the R2 object is written only after a successful inference, and a failed log insert
 * removes it again so a failed scan never leaves an orphan object behind.
 */
export const aiRoutes = new Hono<AppEnv>();

const FALLBACK_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const MAX_MULTIPART_BYTES = MAX_SCAN_IMAGE_BYTES + 1_000_000;

function resolveLocale(raw: string | null, fallback: Locale): Locale {
  if (raw === null || raw === "") return fallback;
  if (raw === "en" || raw === "ms") return raw;
  throw new ApiError("INVALID_INPUT", "locale must be en or ms.", 400);
}

aiRoutes.post("/:id/ai-scan", async (c) => {
  const now = nowOf(c);
  // The account supplies locale fallback; the batch/photo/R2 keys are household-scoped.
  const user = requireUser(c);
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);
  const batch = await loadBatchRow(db, dataUserId, c.req.param("id"));
  if (!batch) throw new ApiError("NOT_FOUND", "Batch not found.", 404);

  // Metered upstream call: bound it per signed-in account before reading the upload.
  await enforceRateLimit(
    c.env.DB,
    { scope: "ai-scan", ip: user.id },
    AI_SCAN_RATE_LIMIT,
    now,
  );

  const declaredLength = Number.parseInt(c.req.header("content-length") ?? "", 10);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_MULTIPART_BYTES) {
    throw new ApiError("UPLOAD_TOO_LARGE", "The uploaded image must be 2 MB or smaller.", 413);
  }
  const contentType = (c.req.header("content-type") ?? "").toLowerCase();
  if (!contentType.includes("multipart/form-data")) {
    throw new ApiError("INVALID_INPUT", "Expected a multipart/form-data upload.", 400);
  }

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new ApiError("INVALID_INPUT", "The multipart body could not be read.", 400);
  }
  const fileEntry = form.get("file");
  if (!fileEntry || typeof fileEntry === "string") {
    throw new ApiError("INVALID_INPUT", "The `file` field is required.", 400);
  }
  const file = fileEntry as File;
  if (file.size > MAX_SCAN_IMAGE_BYTES) {
    throw new ApiError("UPLOAD_TOO_LARGE", "The uploaded image must be 2 MB or smaller.", 413);
  }
  const declaredMime = file.type.toLowerCase();
  if (!isAllowedImageMime(declaredMime)) {
    throw new ApiError("UNSUPPORTED_IMAGE", "Only WebP, JPEG and PNG photos are supported.", 415);
  }
  const buffer = await file.arrayBuffer();
  const sniffed = sniffImageType(new Uint8Array(buffer));
  if (!sniffed) {
    throw new ApiError(
      "UNSUPPORTED_IMAGE",
      "The file is not a valid WebP, JPEG or PNG image.",
      415,
    );
  }

  const settings = await loadUserSettings(db, user.id);
  const localeField = form.get("locale");
  const locale = resolveLocale(typeof localeField === "string" ? localeField : null, settings.language);

  // Inference first: a failed/quota-limited scan must not leave a photo object behind.
  const outcome = await runAiScan({
    ai: c.env.AI,
    model: c.env.AI_VISION_MODEL || FALLBACK_MODEL,
    image: buffer,
    mime: sniffed,
    locale,
    currentStage: batch.stage as Stage,
    now,
    mock: isMockAiEnabled(c.env.DEV_MOCK_AI),
  });

  const key = buildPhotoKey(dataUserId, batch.id, now, extensionForImageMime(sniffed));
  await c.env.PHOTOS.put(key, buffer, {
    httpMetadata: {
      contentType: sniffed,
      cacheControl: "private, max-age=31536000, immutable",
    },
  });

  try {
    const { row } = await insertLogIfAbsent(db, {
      id: crypto.randomUUID(),
      batchId: batch.id,
      userId: dataUserId,
      logType: "ai_scan",
      photoR2Key: key,
      aiHealthStatus: outcome.result.health_status,
      aiRawJson: outcome.rawJson,
      createdAt: now,
    });
    const body: ScanResponse = {
      log: toLogView(row),
      result: outcome.result,
      engine: outcome.engine,
      suggestedStage: outcome.suggestedStage,
    };
    return c.json(body);
  } catch (error) {
    // The inference succeeded but the log write failed: drop the object so the bucket
    // never accumulates photos no row points at. Cleanup is best-effort.
    try {
      await c.env.PHOTOS.delete(key);
    } catch (cleanupError) {
      console.error("ai scan: failed to delete orphan photo object", key, cleanupError);
    }
    throw error;
  }
});
