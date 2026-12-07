import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/system.css";

import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import "./lib/i18n";
import { queryClient } from "./lib/hooks";
import { ThemeProvider } from "./lib/theme";
import { registerServiceWorker } from "./pwa";
import { resolveSession, router } from "./router";
import { SessionSplash } from "./components/shell/SessionSplash";

registerServiceWorker();

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");

/**
 * Resolve the session before the router mounts. The root route awaits the same
 * query, so this gate only delays the first render until the answer is cached —
 * and it means a cold boot shows the designed splash, never a flash of `/masuk`
 * or an empty shell while `/api/session` is in flight.
 */
const SPLASH_MIN_VISIBLE_MS = 300;

function Boot() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    // Hold the splash for a beat even when the session answer is already cached: a
    // 40 ms flash of the card reads as a glitch, not as a boot screen.
    const beat = new Promise<void>((resolve) => {
      window.setTimeout(resolve, SPLASH_MIN_VISIBLE_MS);
    });
    void Promise.all([resolveSession(), beat]).finally(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!ready) return <SessionSplash />;

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}

createRoot(container).render(
  <StrictMode>
    <ThemeProvider>
      <Boot />
    </ThemeProvider>
  </StrictMode>,
);
