import { describe, expect, it } from "vitest";
import {
  aiErrorFor,
  buildAiInput,
  buildMockAiResult,
  isAiQuotaError,
  isMockAiEnabled,
  mockRawJson,
  runAiScan,
  secondsUntilUtcMidnight,
  suggestedStageFor,
  type AiBindingLike,
} from "./workers-ai.js";
import { ApiError } from "../lib/api-error.js";

const VALID_AI_JSON = JSON.stringify({
  health_status: "needs_attention",
  estimated_stage: "seedling",
  issues_detected: ["slight yellowing on lower leaves"],
  recommended_action: "Top up the AB solution and check light exposure.",
  summary: "Mild nutrient deficiency signs on a mostly healthy plant.",
});

function fakeAi(handler: (model: string, inputs: Record<string, unknown>) => Promise<unknown>): AiBindingLike {
  return { run: handler };
}

describe("AI scan JSON handling", () => {
  it("parses a valid Workers AI JSON reply", async () => {
    const outcome = await runAiScan({
      ai: fakeAi(async () => ({ response: VALID_AI_JSON })),
      model: "test-model",
      mime: "image/jpeg",
      image: new Uint8Array([1, 2, 3]),
      locale: "en",
      currentStage: "germination",
      now: 0,
      mock: false,
    });
    expect(outcome.engine).toBe("workers-ai");
    expect(outcome.result.health_status).toBe("needs_attention");
    expect(outcome.suggestedStage).toBe("seedling");
    expect(JSON.parse(outcome.rawJson)).toMatchObject({
      health_status: "needs_attention",
      estimated_stage: "seedling",
    });
  });

  it("parses an OpenAI-style chat-completion reply from the vision model", async () => {
    const outcome = await runAiScan({
      ai: fakeAi(async () => ({ choices: [{ message: { content: VALID_AI_JSON } }] })),
      model: "test-model",
      mime: "image/jpeg",
      image: new Uint8Array([1]),
      locale: "en",
      currentStage: "seedling",
      now: 0,
      mock: false,
    });
    expect(outcome.result.health_status).toBe("needs_attention");
    expect(outcome.suggestedStage).toBeNull();
  });

  it("sends the photo as a base64 data URL in a chat message (Gemma 4 vision schema)", () => {
    const input = buildAiInput(new Uint8Array([0xff, 0xd8, 0xff, 0xdb]), "en", "image/jpeg");
    expect(input.messages[0]?.role).toBe("user");
    expect(input.messages[0]?.content[0]).toMatchObject({ type: "text" });
    expect(input.messages[0]?.content[1]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/jpeg;base64,/9j/2w==" },
    });
    expect(input.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(input).not.toHaveProperty("prompt");
    expect(input).not.toHaveProperty("image");
  });

  it("recovers JSON wrapped in a code fence", async () => {
    const outcome = await runAiScan({
      ai: fakeAi(async () => `Here you go:\n\`\`\`json\n${VALID_AI_JSON}\n\`\`\``),
      model: "test-model",
      mime: "image/jpeg",
      image: new Uint8Array([1]),
      locale: "ms",
      currentStage: "seedling",
      now: 0,
      mock: false,
    });
    expect(outcome.engine).toBe("workers-ai");
    expect(outcome.suggestedStage).toBeNull();
  });

  it("never fabricates a diagnosis: unparseable output is AI_UNAVAILABLE", async () => {
    const attempt = runAiScan({
      ai: fakeAi(async () => "I cannot analyse this picture."),
      model: "test-model",
      mime: "image/jpeg",
      image: new Uint8Array([1]),
      locale: "en",
      currentStage: "seedling",
      now: 0,
      mock: false,
    });
    await expect(attempt).rejects.toMatchObject({ code: "AI_UNAVAILABLE", status: 503 });
  });

  it("maps quota errors to 429 AI_DAILY_LIMIT_REACHED with a retry window", () => {
    const now = Date.UTC(2026, 5, 1, 23, 30, 0);
    const error = aiErrorFor({ status: 429, message: "429 Too Many Requests" }, now);
    expect(error.code).toBe("AI_DAILY_LIMIT_REACHED");
    expect(error.status).toBe(429);
    expect(error.retryAfterSeconds).toBe(30 * 60);
  });

  it("maps everything else to 503 AI_UNAVAILABLE", () => {
    const error = aiErrorFor(new Error("model exploded"), Date.now());
    expect(error.code).toBe("AI_UNAVAILABLE");
    expect(error.status).toBe(503);
    expect(error.retryAfterSeconds).toBeUndefined();
  });

  it("recognises the quota signals Workers AI uses", () => {
    expect(isAiQuotaError({ status: 429 })).toBe(true);
    expect(isAiQuotaError(new Error("429 Too Many Requests"))).toBe(true);
    expect(isAiQuotaError(new Error("Daily free allocation of 10,000 Neurons exceeded"))).toBe(true);
    expect(isAiQuotaError(new Error("rate limit exceeded for this model"))).toBe(true);
    expect(isAiQuotaError(new Error("CUDA out of memory"))).toBe(false);
    expect(isAiQuotaError({ message: "internal error" })).toBe(false);
  });

  it("computes seconds until 00:00 UTC (the Workers AI quota reset)", () => {
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 0, 1, 23, 59, 0))).toBe(60);
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 0, 1, 0, 0, 0))).toBe(86_400);
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 0, 1, 12, 0, 0))).toBe(43_200);
  });

  it("rethrows binding failures as AI_UNAVAILABLE and quota failures as 429", async () => {
    const base = {
      model: "m",
      mime: "image/jpeg",
      image: new Uint8Array([1]),
      locale: "en" as const,
      currentStage: "germination" as const,
      mock: false,
      now: Date.UTC(2026, 0, 1, 0, 0, 0),
    };
    await expect(
      runAiScan({
        ...base,
        ai: fakeAi(async () => {
          throw new Error("workers ai is down");
        }),
      }),
    ).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    await expect(
      runAiScan({
        ...base,
        ai: fakeAi(async () => {
          throw new Error("AI quota exceeded: daily limit reached");
        }),
      }),
    ).rejects.toMatchObject({ code: "AI_DAILY_LIMIT_REACHED" });
  });

  it("uses the DEV_MOCK_AI deterministic result engine `mock` (never fabricated as real)", async () => {
    expect(isMockAiEnabled("1")).toBe(true);
    expect(isMockAiEnabled("0")).toBe(false);
    expect(isMockAiEnabled(undefined)).toBe(false);
    const outcome = await runAiScan({
      ai: undefined,
      model: "m",
      mime: "image/jpeg",
      image: new Uint8Array([1]),
      locale: "en",
      currentStage: "vegetative",
      now: 0,
      mock: true,
    });
    expect(outcome.engine).toBe("mock");
    expect(outcome.result.estimated_stage).toBe("vegetative");
    expect(outcome.suggestedStage).toBeNull();
    expect(JSON.parse(outcome.rawJson)).toMatchObject({ mock: true });
    expect(JSON.parse(mockRawJson(buildMockAiResult("ms", "germination")))).toMatchObject({
      mock: true,
      health_status: "healthy",
    });
  });

  it("throws AI_UNAVAILABLE when the AI binding is missing", async () => {
    await expect(
      runAiScan({
        ai: undefined,
        model: "m",
        mime: "image/jpeg",
        image: new Uint8Array([1]),
        locale: "en",
        currentStage: "germination",
        now: 0,
        mock: false,
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it("builds the model input from the shared prompt", () => {
    const input = buildAiInput(new Uint8Array([10, 20, 30]), "ms", "image/webp");
    const textPart = input.messages[0]?.content[0];
    expect(textPart).toMatchObject({ type: "text" });
    expect((textPart as { text: string }).text).toContain("Bahasa Melayu");
    expect((textPart as { text: string }).text).toContain('"health_status"');
    expect(input.messages[0]?.content[1]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/webp;base64,ChQe" },
    });
  });

  it("computes suggestedStage only when the estimate differs", () => {
    expect(suggestedStageFor("seedling", "seedling")).toBeNull();
    expect(suggestedStageFor("seedling", "vegetative")).toBe("vegetative");
  });
});
