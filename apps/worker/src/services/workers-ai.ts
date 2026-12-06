import { buildAiPrompt, parseAiScanResult, type AiScanResult, type Locale, type Stage } from "@ponica/shared";
import { ApiError } from "../lib/api-error.js";

/**
 * Workers AI photo scan (implementation-notes D6, technical spec §6.4).
 *
 * Pure helpers live here so the error mapping and "never fabricate a diagnosis" rule are
 * unit-tested in Node; `runAiScan` takes the AI binding as an argument.
 */
export const AI_ENGINE = "workers-ai";
export const MOCK_ENGINE = "mock";
export const AI_RETRY_AFTER_FALLBACK_SECONDS = 60;

export interface AiScanOutcome {
  result: AiScanResult;
  engine: "workers-ai" | "mock";
  /** The raw JSON stored in `batch_logs.ai_raw_json`. */
  rawJson: string;
  /** The model's stage estimate when it differs from the batch's current stage. */
  suggestedStage: Stage | null;
}

/** Local-only deterministic scan (`DEV_MOCK_AI=1`); never enabled in production. */
export function isMockAiEnabled(value: string | undefined): boolean {
  return value === "1";
}

export function buildMockAiResult(locale: Locale, currentStage: Stage): AiScanResult {
  const estimated: Exclude<Stage, "harvested"> =
    currentStage === "harvested" ? "ready_to_harvest" : currentStage;
  if (locale === "en") {
    return {
      health_status: "healthy",
      estimated_stage: estimated,
      issues_detected: [],
      recommended_action: "Check the water level and top up the AB solution if it has dropped.",
      summary: "Mock scan for local development: the plant looks healthy.",
    };
  }
  return {
    health_status: "healthy",
    estimated_stage: estimated,
    issues_detected: [],
    recommended_action: "Periksa paras air dan tambah larutan AB jika ia sudah menurun.",
    summary: "Imbasan olok-olok untuk pembangunan setempat: tanaman kelihatan sihat.",
  };
}

export function mockRawJson(result: AiScanResult): string {
  return JSON.stringify({ mock: true, ...result });
}

/** Suggested stage for the UI's non-destructive "Update stage" chip. */
export function suggestedStageFor(batchStage: Stage, estimate: Stage): Stage | null {
  return estimate !== batchStage ? estimate : null;
}

/** Model input for image+prompt Workers AI models. */
export function buildAiInput(image: ArrayBuffer | Uint8Array, locale: Locale): {
  prompt: string;
  image: number[];
} {
  const bytes = image instanceof Uint8Array ? image : new Uint8Array(image);
  return { prompt: buildAiPrompt(locale), image: [...bytes] };
}

export interface AiErrorShape {
  status?: unknown;
  code?: unknown;
  message?: unknown;
  cause?: unknown;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.message;
  if (value && typeof value === "object" && "message" in value) {
    const message = (value as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "";
}

/**
 * Workers AI quota/limit failures come through as plain errors whose message includes
 * the daily quota or an HTTP 429. Match conservatively: only clear quota signals map to
 * the fixed `AI_DAILY_LIMIT_REACHED` 429; everything else stays `AI_UNAVAILABLE`.
 */
export function isAiQuotaError(error: unknown): boolean {
  const candidates: string[] = [];
  if (error && typeof error === "object") {
    const shape = error as AiErrorShape;
    if (typeof shape.status === "number" && shape.status === 429) return true;
    if (typeof shape.code === "number" && shape.code === 429) return true;
    if (typeof shape.code === "string" && shape.code.toLowerCase().includes("429")) return true;
    candidates.push(textOf(shape.message), textOf(shape.cause));
  }
  const message = `${textOf(error)} ${candidates.join(" ")}`.toLowerCase();
  if (message.includes("429") || message.includes("too many requests")) return true;
  if (message.includes("neurons") || message.includes("daily limit") || message.includes("daily quota")) {
    return true;
  }
  if (message.includes("quota") || message.includes("rate limit") || message.includes("rate-limit")) {
    return true;
  }
  return false;
}

/** Seconds until 00:00 UTC (the Workers AI daily quota reset, spec §6.4). */
export function secondsUntilUtcMidnight(now: number): number {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const nextMidnight = Math.floor(now / DAY_MS) * DAY_MS + DAY_MS;
  return Math.max(1, Math.ceil((nextMidnight - now) / 1000));
}

/** Map any Workers AI failure onto the documented ApiError codes. */
export function aiErrorFor(error: unknown, now: number): ApiError {
  if (isAiQuotaError(error)) {
    return new ApiError(
      "AI_DAILY_LIMIT_REACHED",
      "Daily free AI scan limit reached. The quota resets at 00:00 UTC.",
      429,
      secondsUntilUtcMidnight(now),
    );
  }
  return new ApiError(
    "AI_UNAVAILABLE",
    "The AI scan service is unavailable right now. Try again later.",
    503,
  );
}

export class AiParseError extends Error {
  constructor() {
    super("The AI returned an unreadable answer.");
    this.name = "AiParseError";
  }
}

export interface AiBindingLike {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface RunAiScanOptions {
  ai: AiBindingLike | undefined;
  model: string;
  image: ArrayBuffer | Uint8Array;
  locale: Locale;
  currentStage: Stage;
  now: number;
  mock: boolean;
  mockEnabledLabel?: string;
}

/**
 * Run one scan. Returns a validated result or throws `AI_*` ApiErrors. The caller stores
 * the R2 photo first; a parse failure deliberately inserts no log row.
 */
export async function runAiScan(options: RunAiScanOptions): Promise<AiScanOutcome> {
  if (options.mock) {
    const result = buildMockAiResult(options.locale, options.currentStage);
    return {
      result,
      engine: MOCK_ENGINE,
      rawJson: mockRawJson(result),
      suggestedStage: suggestedStageFor(options.currentStage, result.estimated_stage),
    };
  }
  if (!options.ai) {
    throw new ApiError("AI_UNAVAILABLE", "AI is not configured on this instance.", 503);
  }
  let raw: unknown;
  try {
    raw = await options.ai.run(options.model, {
      ...buildAiInput(options.image, options.locale),
    });
  } catch (error) {
    throw aiErrorFor(error, options.now);
  }
  const result = parseAiScanResult(raw);
  if (!result) {
    throw new ApiError(
      "AI_UNAVAILABLE",
      "The AI returned an unreadable answer. Nothing was logged; try again.",
      503,
    );
  }
  return {
    result,
    engine: AI_ENGINE,
    // The validated structured response is stored verbatim; the model wrapper text is not.
    rawJson: JSON.stringify(result),
    suggestedStage: suggestedStageFor(options.currentStage, result.estimated_stage),
  };
}
