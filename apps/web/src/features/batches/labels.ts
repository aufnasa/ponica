import type { HealthStatus, Stage } from "@ponica/shared";

export { useLocale } from "./shell";

/** Shared-stage labels live in the `common` namespace so every workstream agrees. */
export const STAGE_LABEL_KEYS: Record<Stage, string> = {
  germination: "stages.germination",
  seedling: "stages.seedling",
  vegetative: "stages.vegetative",
  ready_to_harvest: "stages.readyToHarvest",
  harvested: "stages.harvested",
};

export const HEALTH_LABEL_KEYS: Record<HealthStatus, string> = {
  healthy: "health.healthy",
  needs_attention: "health.needsAttention",
  critical: "health.critical",
};

export function stageLabelKey(stage: Stage): string {
  return STAGE_LABEL_KEYS[stage];
}

/** Epoch ms of 00:00 MYT for a `YYYY-MM-DD` value coming out of the date field. */
export function dateKeyToMytTimestamp(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  if (!year || !month || !day) return Number.NaN;
  return Date.UTC(year, month - 1, day) - 8 * 60 * 60 * 1000;
}
