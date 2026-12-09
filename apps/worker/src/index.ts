/**
 * Ponica — single Cloudflare Worker.
 *
 * Hono 5 API under `/api/*` (D1 + Drizzle, R2 photos, KV, Workers AI, Web Push) plus
 * Cloudflare Workers Static Assets for the built Vite PWA. `run_worker_first` is enabled
 * in wrangler.jsonc, so every request reaches this Worker; non-API paths are delegated to
 * `env.ASSETS.fetch()`, whose `single-page-application` not-found handling serves the SPA
 * shell for client-side routes.
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { runReminderJob } from "./cron.js";
import type { AppEnv, Env } from "./env.js";
import { ApiError, codeForStatus, errorBody } from "./lib/api-error.js";
import { attachNow, attachSession, securityGuard } from "./middleware.js";
import type { MiddlewareHandler } from "hono";
import { aiRoutes } from "./routes/ai.js";
import { authRoutes } from "./routes/auth.js";
import { batchRoutes } from "./routes/batches.js";
import { cropRoutes } from "./routes/crops.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { registerMiscRoutes } from "./routes/misc.js";
import { userRoutes } from "./routes/users.js";
import { photoRoutes } from "./routes/photos.js";
import { pushRoutes } from "./routes/push.js";
import { systemRoutes } from "./routes/systems.js";

const app = new Hono<AppEnv>();

/**
 * Baseline response hardening for every API response: no MIME sniffing, no referrer or
 * framing, no caching of authenticated JSON, and HSTS when the request arrived over TLS
 * (directly or through a TLS-terminating proxy). The photo proxy overrides the cache
 * directive with its own private/immutable value after this middleware runs.
 */
const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  const forwardedProto = (c.req.header("x-forwarded-proto") ?? "").split(",")[0]?.trim().toLowerCase();
  const secure = forwardedProto === "https" || c.req.url.startsWith("https:");
  c.header("x-content-type-options", "nosniff");
  c.header("referrer-policy", "no-referrer");
  c.header("x-frame-options", "DENY");
  c.header("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
  c.header("cache-control", "no-store");
  if (secure) {
    c.header("strict-transport-security", "max-age=31536000; includeSubDomains");
  }
  await next();
};

// Request pipeline for the API only; the SPA is served untouched by the assets binding.
app.use("/api/*", securityHeaders);
app.use("/api/*", attachNow);
app.use("/api/*", securityGuard);
app.use("/api/*", attachSession);

app.route("/api/auth", authRoutes);
app.route("/api/dashboard", dashboardRoutes);
app.route("/api/systems", systemRoutes);
app.route("/api/crops", cropRoutes);
app.route("/api/batches", batchRoutes);
app.route("/api/batches", aiRoutes);
app.route("/api/photos", photoRoutes);
app.route("/api/push", pushRoutes);
app.route("/api/users", userRoutes);
registerMiscRoutes(app);

// `/api/*` misses are JSON 404s; everything else is the SPA shell (assets not-found
// handling = single-page-application, so deep links fall back to index.html).
app.notFound((c) => {
  if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
    return c.json(errorBody({ code: "NOT_FOUND", message: "Not found." }), 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

app.onError((error, c) => {
  if (error instanceof ApiError) {
    if (error.retryAfterSeconds !== undefined) {
      c.header("retry-after", String(error.retryAfterSeconds));
    }
    return c.json(
      errorBody(error),
      error.status as ContentfulStatusCode,
    );
  }
  if (error instanceof HTTPException) {
    const code = codeForStatus(error.status);
    return c.json(
      errorBody({ code, message: error.message || "Request failed." }),
      error.status as ContentfulStatusCode,
    );
  }
  console.error("Unhandled worker error:", error);
  return c.json(
    errorBody({ code: "INTERNAL", message: "Something went wrong. Please try again." }),
    500,
  );
});

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    try {
      const result = await runReminderJob(env, controller.scheduledTime);
      console.log("cron reminder job complete", JSON.stringify(result));
    } catch (error) {
      console.error("cron reminder job failed", error);
    }
  },
} satisfies ExportedHandler<Env>;
