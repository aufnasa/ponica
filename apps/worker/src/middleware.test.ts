import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { ApiError } from "./lib/api-error.js";
import { securityGuard } from "./middleware.js";

/**
 * The same-origin guard protects mutating API requests. It must not block the local Vite
 * proxy (browser Origin `http://localhost:5173`, Worker URL `http://127.0.0.1:8787`).
 */
const app = new Hono();
app.use("*", securityGuard);
app.post("/api/test", (c) => c.json({ ok: true }));
app.onError((error, c) => {
  if (error instanceof ApiError) {
    return c.json({ error: error.code }, error.status as 400);
  }
  return c.json({ error: "INTERNAL" }, 500);
});

const request = (url: string, headers: Record<string, string>) =>
  app.request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: "{}",
  });

describe("securityGuard origin check", () => {
  it("accepts a same-origin mutation", async () => {
    const res = await request("https://ponica.example.workers.dev/api/test", {
      origin: "https://ponica.example.workers.dev",
    });
    expect(res.status).toBe(200);
  });

  it("accepts the loopback dev proxy (localhost origin, 127.0.0.1 worker url)", async () => {
    const res = await request("http://127.0.0.1:8787/api/test", {
      origin: "http://localhost:5173",
    });
    expect(res.status).toBe(200);
  });

  it("rejects a non-loopback cross-origin mutation", async () => {
    const res = await request("https://ponica.example.workers.dev/api/test", {
      origin: "https://evil.example",
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "FORBIDDEN" });
  });

  it("rejects text/plain bodies", async () => {
    const res = await request("https://ponica.example.workers.dev/api/test", {
      origin: "https://ponica.example.workers.dev",
      "content-type": "text/plain",
    });
    expect(res.status).toBe(403);
  });
});
