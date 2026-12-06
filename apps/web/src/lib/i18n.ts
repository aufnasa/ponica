import i18n from "i18next";
import { initReactI18next, useTranslation as useI18nextTranslation } from "react-i18next";
import type { Locale } from "@ponica/shared";

/**
 * One namespace per workstream, discovered eagerly so the initial render never suspends.
 * BM is the default; the persisted choice lives in localStorage under `ponica.lang`.
 */
type Bundle = Record<string, Record<string, unknown>>;

const modules = import.meta.glob("../i18n/resources/*/*.json", { eager: true }) as Record<
  string,
  { default?: unknown } | Record<string, unknown>
>;

const resources: Record<Locale, Bundle> = { en: {}, ms: {} };
const namespaces = new Set<string>();

for (const [path, module] of Object.entries(modules)) {
  const match = /\/resources\/(en|ms)\/([^/]+)\.json$/.exec(path);
  if (!match) continue;
  const locale = match[1] as Locale;
  const namespace = match[2];
  if (!namespace) continue;
  const value = (module as { default?: unknown }).default ?? module;
  resources[locale][namespace] = (value ?? {}) as Record<string, unknown>;
  namespaces.add(namespace);
}

export const LANG_STORAGE_KEY = "ponica.lang";
export const DEFAULT_LOCALE: Locale = "ms";

export function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "ms";
}

function readStoredLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  try {
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
    return isLocale(stored) ? stored : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

let currentLocale: Locale = readStoredLocale();

function syncDocumentLanguage(locale: Locale): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
}

syncDocumentLanguage(currentLocale);

void i18n.use(initReactI18next).init({
  resources,
  lng: currentLocale,
  fallbackLng: DEFAULT_LOCALE,
  ns: [...namespaces].sort(),
  defaultNS: "common",
  initAsync: false,
  interpolation: { escapeValue: false },
  returnNull: false,
  react: { useSuspense: false },
});

export function getLocale(): Locale {
  const language = i18n.resolvedLanguage ?? i18n.language;
  return isLocale(language) ? language : currentLocale;
}

/** Applies a locale locally (i18next, `<html lang>`, localStorage). Never throws. */
export function applyLocale(locale: Locale): void {
  if (!isLocale(locale)) return;
  currentLocale = locale;
  syncDocumentLanguage(locale);
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, locale);
  } catch {
    /* storage can be unavailable in private modes; the UI still switches. */
  }
  if (i18n.language !== locale) {
    void i18n.changeLanguage(locale).then(() => syncDocumentLanguage(locale));
  }
}

/** Switch the UI language instantly, persist it, and sync the server when signed in. */
export interface SetLocaleOptions {
  /** Skip the fire-and-forget server sync (used by the anonymous auth screen). */
  syncServer?: boolean;
}

export function setLocale(locale: Locale, options?: SetLocaleOptions): void {
  if (!isLocale(locale)) return;
  const changed = getLocale() !== locale;
  applyLocale(locale);
  if (!changed) return;
  if (options?.syncServer === false) return;
  // Fire-and-forget: unauthenticated use must never surface an error.
  void import("./api")
    .then(({ api }) => api.updateSettings({ language: locale }))
    .catch(() => {
      /* signed out or offline — the local choice still applies. */
    });
}

/** Reactive locale for pages and components (re-renders on language change). */
export function useLocale(): Locale {
  const { i18n: instance } = useI18nextTranslation();
  const language = instance.resolvedLanguage ?? instance.language;
  return isLocale(language) ? language : currentLocale;
}

export { useTranslation } from "react-i18next";
export { i18n };
export default i18n;
