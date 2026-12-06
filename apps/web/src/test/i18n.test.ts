import { describe, expect, it } from "vitest";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Bundle = Record<string, Json>;

const modules = import.meta.glob("../i18n/resources/*/*.json", { eager: true }) as Record<
  string,
  { default?: unknown } | Record<string, unknown>
>;

const resources: Record<"en" | "ms", Record<string, Bundle>> = { en: {}, ms: {} };

for (const [path, module] of Object.entries(modules)) {
  const match = /\/resources\/(en|ms)\/([^/]+)\.json$/.exec(path);
  if (!match) continue;
  const locale = match[1] as "en" | "ms";
  const namespace = match[2];
  if (!namespace) continue;
  const value = (module as { default?: unknown }).default ?? module;
  resources[locale][namespace] = (value ?? {}) as Bundle;
}

function flattenKeys(value: Json, prefix = ""): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return prefix ? [prefix] : [];
  }
  return Object.entries(value).flatMap(([key, child]) =>
    flattenKeys(child, prefix ? `${prefix}.${key}` : key),
  );
}

function lookup(bundle: Bundle, dotted: string): Json | undefined {
  return dotted.split(".").reduce<Json | undefined>((current, part) => {
    if (current === null || typeof current !== "object" || Array.isArray(current)) return undefined;
    return (current as Bundle)[part];
  }, bundle);
}

describe("i18n resource completeness", () => {
  const namespaces = Object.keys(resources.ms).sort();

  it("loads a bundle for every namespace in both languages", () => {
    expect(namespaces.length).toBeGreaterThan(0);
    const enNamespaces = Object.keys(resources.en).sort();
    expect(enNamespaces).toEqual(namespaces);
  });

  it.each(namespaces)("namespace %s has identical keys in BM and EN", (namespace) => {
    const ms = resources.ms[namespace] ?? {};
    const en = resources.en[namespace] ?? {};
    const msKeys = new Set(flattenKeys(ms));
    const enKeys = new Set(flattenKeys(en));
    const missingInEn = [...msKeys].filter((key) => !enKeys.has(key));
    const missingInMs = [...enKeys].filter((key) => !msKeys.has(key));
    expect({ namespace, missingInEn, missingInMs }).toEqual({
      namespace,
      missingInEn: [],
      missingInMs: [],
    });
  });

  it.each(namespaces)("namespace %s has no empty strings", (namespace) => {
    for (const locale of ["ms", "en"] as const) {
      const bundle = resources[locale][namespace] ?? {};
      for (const key of flattenKeys(bundle)) {
        const value = lookup(bundle, key);
        if (typeof value === "string") {
          expect(value.trim().length, `${locale}/${namespace}:${key}`).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe("common namespace contract keys", () => {
  // Guaranteed by web-shell (frontend-contract §10).
  const required = [
    "nav.hariIni",
    "nav.sistem",
    "nav.tanam",
    "nav.tetapan",
    "nav.rekod",
    "app.tagline",
    "actions.save",
    "actions.cancel",
    "actions.delete",
    "actions.edit",
    "actions.close",
    "actions.back",
    "actions.retry",
    "actions.dismiss",
    "actions.reload",
    "actions.confirm",
    "actions.add",
    "actions.viewAll",
    "actions.seeAll",
    "status.ok",
    "status.due",
    "status.overdue",
    "status.done",
    "status.active",
    "status.cancelled",
    "status.draft",
    "status.needsAction",
    "status.critical",
    "stages.germination",
    "stages.seedling",
    "stages.vegetative",
    "stages.readyToHarvest",
    "stages.harvested",
    "methods.kratky",
    "methods.dwc",
    "methods.nft",
    "methods.wick",
    "health.healthy",
    "health.needsAttention",
    "health.critical",
    "relative.today",
    "relative.tomorrow",
    "relative.yesterday",
    "relative.inDays",
    "relative.overdueDays",
    "relative.daysAgo",
    "units.days",
    "units.day",
    "units.slots",
    "units.liter",
    "units.ml",
    "units.cm",
    "a11y.loading",
    "a11y.close",
    "a11y.openMenu",
    "a11y.moreActions",
    "errors.generic",
    "errors.network",
    "errors.required",
    "errors.invalid",
    "errors.rateLimited",
    "errors.aiLimit",
    "errors.signupsLocked",
    "errors.invalidCredentials",
    "pwa.updateTitle",
    "pwa.updateBody",
    "pwa.reload",
    "pwa.offline",
    "pwa.pushPromptTitle",
    "timeline.lanes.system",
    "timeline.lanes.nursery",
    "timeline.today",
    "quickAdd.title",
    "quickAdd.batch",
    "quickAdd.topUp",
    "quickAdd.scan",
    "quickAdd.note",
  ];

  it("defines every guaranteed key in both languages", () => {
    const missing: string[] = [];
    for (const locale of ["ms", "en"] as const) {
      const bundle = resources[locale].common ?? {};
      for (const key of required) {
        if (lookup(bundle, key) === undefined) missing.push(`${locale}:${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("keeps the fixed AI daily-limit copy from technical-spec §6.4", () => {
    const ms = lookup(resources.ms.common ?? {}, "errors.aiLimit");
    const en = lookup(resources.en.common ?? {}, "errors.aiLimit");
    expect(ms).toBe(
      "Had imbasan AI percuma harian telah dicapai. Kuota akan ditetapkan semula pada 8:00 pagi MYT (00:00 UTC). Anda masih boleh merekod secara manual.",
    );
    expect(en).toBe(
      "Daily free AI scan limit reached. Quota resets at 8:00 AM MYT (00:00 UTC). You can still log manually.",
    );
  });
});
