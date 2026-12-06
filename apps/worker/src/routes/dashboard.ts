import {
  deriveStats,
  deriveSystemViews,
  deriveTasks,
  deriveZeroGap,
  todayKey,
  type DashboardResponse,
} from "@ponica/shared";
import { Hono } from "hono";
import { getDb } from "../db/context.js";
import { toHydroSystem } from "../db/mappers.js";
import { loadBatchViews, loadRecentActivities, loadSystemRows } from "../db/queries.js";
import { ensurePresetsSeeded } from "../db/seeding.js";
import type { AppEnv } from "../env.js";
import { nowOf, requireDataUserId } from "../lib/http.js";

/**
 * `GET /api/dashboard` — one request for Hari Ini. Everything is derived with the shared
 * helpers so the web app and the worker cannot disagree about due dates or stats.
 */
export const dashboardRoutes = new Hono<AppEnv>();

dashboardRoutes.get("/", async (c) => {
  const now = nowOf(c);
  // Dashboard is shared household data: members see the owner's garden.
  const dataUserId = requireDataUserId(c);
  const db = getDb(c.env.DB);

  await ensurePresetsSeeded(db, now);

  const [systemRows, allBatches, recentLogs] = await Promise.all([
    loadSystemRows(db, dataUserId),
    loadBatchViews(db, dataUserId),
    loadRecentActivities(db, dataUserId, 3),
  ]);
  const activeBatches = allBatches.filter((batch) => batch.status === "active");
  const systems = deriveSystemViews(systemRows.map(toHydroSystem), activeBatches);
  const tasks = deriveTasks(activeBatches, now);
  const zeroGap = deriveZeroGap(activeBatches, now);
  const stats = deriveStats(activeBatches, systems, tasks, now);

  const body: DashboardResponse = {
    now,
    todayKey: todayKey(now),
    tasks,
    batches: activeBatches,
    zeroGap,
    recentLogs,
    systemCount: systems.length,
    systems,
    stats,
  };
  return c.json(body);
});
