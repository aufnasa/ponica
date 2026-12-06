import { aiScanResultSchema } from "./schemas.js";
import type { AiScanResult } from "./types.js";

/**
 * Workers AI models are asked for strict JSON, but a reply can still arrive fenced or
 * with a stray sentence. Extract the first balanced top-level object and validate it.
 * Returns null when nothing valid can be recovered — the caller must not fabricate a result.
 */
export function parseAiScanResult(raw: unknown): AiScanResult | null {
  if (raw !== null && typeof raw === "object") {
    const direct = aiScanResultSchema.safeParse(raw);
    if (direct.success) return direct.data;
  }
  const text = extractText(raw);
  if (!text) return null;

  const objectText = findFirstJsonObject(text);
  if (!objectText) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(objectText);
  } catch {
    return null;
  }
  const result = aiScanResultSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

function extractText(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    for (const key of ["response", "text", "result", "output"]) {
      const value = record[key];
      if (typeof value === "string") return value;
    }
  }
  return null;
}

/** Scan for the first `{` whose matching `}` closes at depth zero, respecting strings. */
export function findFirstJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Prompt shared by the worker and its tests. Language follows the UI locale. */
export function buildAiPrompt(locale: "en" | "ms"): string {
  const language = locale === "en" ? "English" : "Bahasa Melayu";
  return [
    "You are helping a Malaysian beginner hydroponic grower check one plant photo.",
    "Look only at what is visible. Do not invent pH, EC, yield, or disease claims.",
    `Answer in ${language}.`,
    "Return STRICT JSON only, with exactly these keys:",
    '{"health_status":"healthy|needs_attention|critical","estimated_stage":"germination|seedling|vegetative|ready_to_harvest","issues_detected":["..."],"recommended_action":"...","summary":"..."}',
    "Rules: issues_detected is an array of at most 4 short observable points; use an empty array when the plant looks healthy.",
    "recommended_action is one or two practical sentences a beginner can do today.",
    "summary is one short sentence. No markdown, no code fences, no extra keys.",
  ].join("\n");
}
