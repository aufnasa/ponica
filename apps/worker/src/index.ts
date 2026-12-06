/**
 * Ponica — single Cloudflare Worker.
 * Smoke scaffold; the full Hono app is implemented in subsequent tasks.
 */
import { Hono } from "hono";

export interface Env {
  DB: D1Database;
  PHOTOS: R2Bucket;
  KV: KVNamespace;
  ASSETS: Fetcher;
  AI: Ai;
  APP_VERSION: string;
  AI_VISION_MODEL: string;
  UPSTREAM_REPO: string;
}

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true, version: c.env.APP_VERSION ?? "0.0.0" }));

app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
