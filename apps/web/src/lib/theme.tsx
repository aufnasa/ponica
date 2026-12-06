import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { ThemePreference } from "@ponica/shared";

/**
 * System / Light / Dark theme. `<html data-theme>` is the single switch; both
 * `theme-color` meta tags follow the resolved top-bar colour so the installed PWA
 * status bar never mismatches the page.
 */

type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "ponica.theme";

function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

function readStoredPreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

function systemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function resolvePreference(preference: ThemePreference): ResolvedTheme {
  if (preference === "light" || preference === "dark") return preference;
  return systemTheme();
}

/**
 * Resolved canvas colour per theme, as the exact sRGB values from tokens.css.
 * `theme-color` must be a simple colour the OS chrome can apply (hex), so the
 * meta never takes the authored OKLCH dark canvas string ("lab(...)") straight
 * from the custom property. Keep in step with tokens.css --canvas.
 */
const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#f4f6f8",
  dark: "#0a0a0a",
};

function syncThemeColorMeta(resolved: ResolvedTheme): void {
  // Both media-scoped tags are synced so an explicit Light/Dark override matches
  // the rendered canvas and the installed-PWA status bar.
  const color = THEME_COLORS[resolved];
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute("content", color);
  }
}

/** iOS standalone: "default" = light status bar (dark glyphs), "black" = dark bar (light glyphs). */
function syncStatusBarMeta(resolved: ResolvedTheme): void {
  const meta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (meta) meta.setAttribute("content", resolved === "dark" ? "black" : "default");
}

function applyResolvedTheme(resolved: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  syncThemeColorMeta(resolved);
  syncStatusBarMeta(resolved);
}

// Apply before React mounts so the first paint already has the right theme.
const initialPreference = readStoredPreference();
applyResolvedTheme(resolvePreference(initialPreference));

interface SetPreferenceOptions {
  /** Skip the fire-and-forget PATCH when applying a server preference on boot. */
  syncServer?: boolean;
}

export interface ThemeContextValue {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference(preference: ThemePreference, options?: SetPreferenceOptions): void;
  /** Alias kept for callers that use `theme` naming. */
  setTheme(preference: ThemePreference, options?: SetPreferenceOptions): void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(initialPreference);
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolvePreference(initialPreference));

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if (preference !== "system") return;
      const next = media.matches ? "dark" : "light";
      setResolved(next);
      applyResolvedTheme(next);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [preference]);

  const setPreference = useCallback(
    (next: ThemePreference, options?: SetPreferenceOptions) => {
      if (!isThemePreference(next)) return;
      setPreferenceState(next);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        /* storage unavailable — the choice still applies for this session */
      }
      const nextResolved = resolvePreference(next);
      setResolved(nextResolved);
      applyResolvedTheme(nextResolved);
      if (options?.syncServer !== false) {
        // Persist to the server when signed in; never surface an error for guests.
        void import("./api")
          .then(({ api }) => api.updateSettings({ theme: next }))
          .catch(() => {});
      }
    },
    [],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      resolved,
      setPreference,
      setTheme: setPreference,
    }),
    [preference, resolved, setPreference],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used inside <ThemeProvider>");
  return context;
}
