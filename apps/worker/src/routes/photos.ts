import { Hono } from "hono";
import type { AppEnv } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { requireDataUserId } from "../lib/http.js";

/**
 * `GET /api/photos/:key{.+}` — private R2 proxy. The key is namespaced by user id, so a
 * valid session can only read its own photos (api-contract §AI photo scan / D12).
 */
export const photoRoutes = new Hono<AppEnv>();

photoRoutes.get("/:key{.+}", async (c) => {
  // Shared household photos are namespaced by the owner (dataUserId): every member who
  // belongs to that household can read them.
  const dataUserId = requireDataUserId(c);
  const key = c.req.param("key");
  if (!key.startsWith(`photos/${dataUserId}/`)) {
    throw new ApiError("NOT_FOUND", "Photo not found.", 404);
  }
  const object = await c.env.PHOTOS.get(key);
  if (!object?.body) {
    throw new ApiError("NOT_FOUND", "Photo not found.", 404);
  }
  const headers = new Headers();
  headers.set("content-type", object.httpMetadata?.contentType ?? "application/octet-stream");
  headers.set("cache-control", "private, max-age=31536000, immutable");
  headers.set("etag", object.httpEtag);
  return new Response(object.body, { status: 200, headers });
});
