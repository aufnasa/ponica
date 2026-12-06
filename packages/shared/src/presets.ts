import type { HydroMethod, Locale, Stage, Tone } from "./types.js";

export interface MethodPreset {
  id: HydroMethod;
  name: string;
  defaultAbIntervalDays: number;
  tone: Tone;
  taglineEn: string;
  taglineMs: string;
  guidanceEn: string;
  guidanceMs: string;
  checksEn: string[];
  checksMs: string[];
}

/**
 * Method defaults per technical spec §6.2. The single `defaultAbIntervalDays` is the
 * reminder cadence; the guidance text carries the full range where the spec gives one.
 */
export const METHOD_PRESETS: Record<HydroMethod, MethodPreset> = {
  kratky: {
    id: "kratky",
    name: "Kratky",
    defaultAbIntervalDays: 7,
    tone: "water",
    taglineEn: "Still reservoir, no pump, no electricity.",
    taglineMs: "Takungan statik, tanpa pam, tanpa elektrik.",
    guidanceEn:
      "Check the water level every 7–10 days. Never fill the water all the way to the top once roots are established — keep an air gap below the net pot.",
    guidanceMs:
      "Semak paras air setiap 7–10 hari. Jangan penuhkan air hingga ke atas selepas akar terbentuk — biarkan ruang udara di bawah bakul semaian.",
    checksEn: [
      "Keep about 2 cm of air gap below the net pot",
      "Top up with diluted AB mix, not plain water only",
      "Shade the reservoir so algae does not grow",
    ],
    checksMs: [
      "Biarkan kira-kira 2 cm ruang udara di bawah bakul semaian",
      "Tambah campuran AB yang dicairkan, bukan air kosong sahaja",
      "Lindungi takungan daripada cahaya supaya alga tidak tumbuh",
    ],
  },
  dwc: {
    id: "dwc",
    name: "DWC",
    defaultAbIntervalDays: 7,
    tone: "sky",
    taglineEn: "Deep water culture with a continuous air pump.",
    taglineMs: "Kultur air dalam dengan pam udara berterusan.",
    guidanceEn:
      "Top up every 7 days and check the air pump. Look at the roots each week — they should stay pale, not brown or slimy.",
    guidanceMs:
      "Tambah larutan setiap 7 hari dan periksa pam udara. Periksa akar setiap minggu — akar sepatutnya cerah, bukan perang atau berlendir.",
    checksEn: ["Air pump running continuously", "Roots pale and firm", "Water covers the roots, not the stem"],
    checksMs: ["Pam udara berjalan berterusan", "Akar cerah dan teguh", "Air menutupi akar, bukan batang"],
  },
  nft: {
    id: "nft",
    name: "NFT",
    defaultAbIntervalDays: 5,
    tone: "plum",
    taglineEn: "Nutrient film technique — a shallow stream in channels.",
    taglineMs: "Teknik filem nutrien — aliran cetek dalam saluran.",
    guidanceEn:
      "Check the reservoir and pump flow every 5–7 days. Keep the thin film moving so roots never dry out.",
    guidanceMs:
      "Periksa takungan dan aliran pam setiap 5–7 hari. Pastikan filem nipis mengalir supaya akar tidak kering.",
    checksEn: ["Film flow reaches the last channel", "Pump inlet clear of roots", "No dry root tips"],
    checksMs: ["Aliran sampai ke saluran terakhir", "Inlet pam tidak tersumbat akar", "Tiada hujung akar kering"],
  },
  wick: {
    id: "wick",
    name: "Wick",
    defaultAbIntervalDays: 7,
    tone: "clay",
    taglineEn: "Passive wick lifting water from a reservoir.",
    taglineMs: "Sumbu pasif mengangkat air dari takungan.",
    guidanceEn:
      "Refill the reservoir every 7 days. Check that the wick stays moist and top up diluted AB mix rather than plain water.",
    guidanceMs:
      "Isi semula takungan setiap 7 hari. Pastikan sumbu kekal lembap dan tambah campuran AB yang dicairkan, bukan air kosong.",
    checksEn: ["Wick moist along its full length", "Reservoir not empty", "Growing medium not bone dry"],
    checksMs: ["Sumbu lembap sepanjang panjangnya", "Takungan tidak kosong", "Medium tanaman tidak kering kontang"],
  },
};

export const METHOD_IDS = ["kratky", "dwc", "nft", "wick"] as const;
export const HYDRO_METHODS: HydroMethod[] = ["kratky", "dwc", "nft", "wick"];

export interface CropPreset {
  id: string;
  nameEn: string;
  nameMs: string;
  germinationDays: number;
  seedlingDays: number;
  vegetativeDays: number;
  abIntervalDays: number;
  tone: Tone;
  notesEn: string;
  notesMs: string;
}

/** Built-in local crop presets — exact values from technical spec §6.3. */
export const CROP_PRESETS: CropPreset[] = [
  {
    id: "kangkung",
    nameEn: "Water Spinach",
    nameMs: "Kangkung",
    germinationDays: 2,
    seedlingDays: 5,
    vegetativeDays: 18,
    abIntervalDays: 7,
    tone: "leaf",
    notesEn: "The fastest of the six; about 25 days from sowing to harvest.",
    notesMs: "Paling cepat antara enam; kira-kira 25 hari dari semai ke tuai.",
  },
  {
    id: "sawi",
    nameEn: "Mustard Greens",
    nameMs: "Sawi",
    germinationDays: 3,
    seedlingDays: 7,
    vegetativeDays: 20,
    abIntervalDays: 7,
    tone: "leaf",
    notesEn: "About 30 days. A forgiving first crop for a balcony system.",
    notesMs: "Kira-kira 30 hari. Tanaman pertama yang mudah untuk sistem balkoni.",
  },
  {
    id: "pak-choy",
    nameEn: "Pak Choy",
    nameMs: "Pak Choy",
    germinationDays: 3,
    seedlingDays: 7,
    vegetativeDays: 25,
    abIntervalDays: 7,
    tone: "leaf",
    notesEn: "About 35 days. Harvest while the heads are still compact.",
    notesMs: "Kira-kira 35 hari. Tuai semasa kepala masih padat.",
  },
  {
    id: "lettuce",
    nameEn: "Lettuce",
    nameMs: "Salad",
    germinationDays: 3,
    seedlingDays: 10,
    vegetativeDays: 27,
    abIntervalDays: 7,
    tone: "leaf",
    notesEn: "About 40 days. The longest leafy preset — plan the nursery tray early.",
    notesMs: "Kira-kira 40 hari. Preset daun yang paling lama — rancang ruang semaian lebih awal.",
  },
  {
    id: "bayam",
    nameEn: "Spinach",
    nameMs: "Bayam",
    germinationDays: 3,
    seedlingDays: 7,
    vegetativeDays: 20,
    abIntervalDays: 7,
    tone: "leaf",
    notesEn: "About 30 days. Pick outer leaves for a longer harvest window.",
    notesMs: "Kira-kira 30 hari. Petik daun luar untuk tempoh tuai yang lebih panjang.",
  },
  {
    id: "pudina",
    nameEn: "Mint",
    nameMs: "Pudina",
    germinationDays: 7,
    seedlingDays: 10,
    vegetativeDays: 25,
    abIntervalDays: 10,
    tone: "sky",
    notesEn: "About 42 days. Slower to start and a lighter feeder than the greens.",
    notesMs: "Kira-kira 42 hari. Lebih lambat bercambah dan kurang memerlukan nutrien berbanding sayuran daun.",
  },
];

export const CROP_PRESET_BY_ID: Record<string, CropPreset> = Object.fromEntries(
  CROP_PRESETS.map((crop) => [crop.id, crop]),
);

export const CUSTOM_CROP_TONE: Tone = "slate";

export interface StageMeta {
  id: Stage;
  labelEn: string;
  labelMs: string;
  shortEn: string;
  shortMs: string;
}

export const STAGE_META: Record<Stage, StageMeta> = {
  germination: {
    id: "germination",
    labelEn: "Germination",
    labelMs: "Semaian",
    shortEn: "Sow",
    shortMs: "Semai",
  },
  seedling: {
    id: "seedling",
    labelEn: "Seedling",
    labelMs: "Anak benih",
    shortEn: "Seedling",
    shortMs: "Anak benih",
  },
  vegetative: {
    id: "vegetative",
    labelEn: "Vegetative",
    labelMs: "Vegetatif",
    shortEn: "Vegetative",
    shortMs: "Vegetatif",
  },
  ready_to_harvest: {
    id: "ready_to_harvest",
    labelEn: "Ready to harvest",
    labelMs: "Sedia tuai",
    shortEn: "Ready",
    shortMs: "Sedia tuai",
  },
  harvested: {
    id: "harvested",
    labelEn: "Harvested",
    labelMs: "Dituai",
    shortEn: "Harvest",
    shortMs: "Tuai",
  },
};

export function cropName(crop: { nameEn: string; nameMs: string }, locale: Locale): string {
  return locale === "en" ? crop.nameEn : crop.nameMs;
}

export function methodName(method: HydroMethod): string {
  return METHOD_PRESETS[method].name;
}

export const STAGE_ORDER: Stage[] = [
  "germination",
  "seedling",
  "vegetative",
  "ready_to_harvest",
  "harvested",
];

/** Crop/method tint helper: identity colour only, never state. */
export function cropTone(tone: Tone | undefined, isPreset = true): Tone {
  return tone ?? (isPreset ? "leaf" : CUSTOM_CROP_TONE);
}

/** Defaults for a fresh account. BM leads; theme follows the OS; reminders on. */
export const DEFAULT_LOCALE: Locale = "ms";
export const DEFAULT_USER_SETTINGS = {
  language: DEFAULT_LOCALE,
  theme: "system",
  signupsOpen: true,
  pushGerminate: true,
  pushAb: true,
  pushHarvest: true,
} as const satisfies import("./types.js").UserSettings;
