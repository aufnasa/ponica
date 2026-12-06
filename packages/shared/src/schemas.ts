import { z } from "zod";

export const localeSchema = z.enum(["en", "ms"]);
export const methodSchema = z.enum(["kratky", "dwc", "nft", "wick"]);
export const stageSchema = z.enum(["germination", "seedling", "vegetative", "ready_to_harvest", "harvested"]);
export const themeSchema = z.enum(["system", "light", "dark"]);
export const healthStatusSchema = z.enum(["healthy", "needs_attention", "critical"]);
export const toneSchema = z.enum(["leaf", "water", "sun", "clay", "sky", "plum", "slate"]);

const emailSchema = z.string().trim().toLowerCase().pipe(z.string().email().max(254));

/** Minimum password length for account creation and first-password claims. */
export const PASSWORD_MIN_LENGTH = 12;

export const signUpSchema = z.object({
  email: emailSchema,
  password: z.string().min(PASSWORD_MIN_LENGTH).max(200),
  name: z.string().trim().max(80).optional(),
  locale: localeSchema.optional(),
});

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});

export const createSystemSchema = z.object({
  name: z.string().trim().min(1).max(60),
  method: methodSchema,
  totalSlots: z.number().int().min(1).max(200),
  defaultAbIntervalDays: z.number().int().min(1).max(60).optional(),
});

export const updateSystemSchema = createSystemSchema.partial();

export const createCropSchema = z
  .object({
    nameEn: z.string().trim().min(1).max(60),
    nameMs: z.string().trim().min(1).max(60),
    germinationDays: z.number().int().min(0).max(60),
    seedlingDays: z.number().int().min(1).max(120),
    vegetativeDays: z.number().int().min(1).max(365),
    abIntervalDays: z.number().int().min(1).max(60),
    notesEn: z.string().trim().max(300).nullish(),
    notesMs: z.string().trim().max(300).nullish(),
    tone: toneSchema.optional(),
  })
  .refine(
    (crop) => crop.germinationDays + crop.seedlingDays + crop.vegetativeDays <= 365,
    { message: "Total grow days must be 365 or fewer.", path: ["vegetativeDays"] },
  );

export const updateCropSchema = z.object({
  nameEn: z.string().trim().min(1).max(60).optional(),
  nameMs: z.string().trim().min(1).max(60).optional(),
  germinationDays: z.number().int().min(0).max(60).optional(),
  seedlingDays: z.number().int().min(1).max(120).optional(),
  vegetativeDays: z.number().int().min(1).max(365).optional(),
  abIntervalDays: z.number().int().min(1).max(60).optional(),
  notesEn: z.string().trim().max(300).nullish(),
  notesMs: z.string().trim().max(300).nullish(),
  tone: toneSchema.optional(),
});

export const createBatchSchema = z.object({
  systemId: z.string().uuid(),
  cropId: z.string().min(1).max(64),
  nextCropId: z.string().min(1).max(64).nullish(),
  slotsUsed: z.number().int().min(1).max(200),
  /** Epoch ms. Omitted = today in MYT. A past date is allowed but capped by the server. */
  startedAt: z.number().int().positive().optional(),
  note: z.string().trim().max(300).optional(),
});

export const advanceStageSchema = z.object({
  stage: stageSchema,
  clientId: z.string().uuid().optional(),
});

export const abTopUpSchema = z.object({
  note: z.string().trim().max(300).optional(),
  amountMl: z.number().int().min(1).max(100_000).optional(),
  clientId: z.string().uuid().optional(),
});

export const noteSchema = z.object({
  note: z.string().trim().min(1).max(1000),
  clientId: z.string().uuid().optional(),
});

export const harvestSchema = z.object({
  note: z.string().trim().max(300).optional(),
  clientId: z.string().uuid().optional(),
});

export const cancelBatchSchema = z.object({
  note: z.string().trim().max(300).optional(),
  clientId: z.string().uuid().optional(),
});

export const startNurserySchema = z.object({
  cropId: z.string().min(1).max(64).optional(),
  slotsUsed: z.number().int().min(1).max(200).optional(),
  startedAt: z.number().int().positive().optional(),
  note: z.string().trim().max(300).optional(),
});

export const updateBatchSchema = z.object({
  nextCropId: z.string().min(1).max(64).nullish(),
  slotsUsed: z.number().int().min(1).max(200).optional(),
});

export const aiScanResultSchema = z.object({
  health_status: healthStatusSchema,
  estimated_stage: z.enum(["germination", "seedling", "vegetative", "ready_to_harvest"]),
  issues_detected: z.array(z.string().trim().min(1).max(160)).max(6),
  recommended_action: z.string().trim().min(1).max(400),
  summary: z.string().trim().min(1).max(500),
});

export const subscribeSchema = z.object({
  endpoint: z.string().url().max(600),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
  locale: localeSchema,
});

export const unsubscribeSchema = z.object({
  endpoint: z.string().url().max(600),
});

export const updateSettingsSchema = z.object({
  language: localeSchema.optional(),
  theme: themeSchema.optional(),
  pushGerminate: z.boolean().optional(),
  pushAb: z.boolean().optional(),
  pushHarvest: z.boolean().optional(),
});

/** Login step 1 — identify an existing, owner-provisioned account. */
export const identifySchema = z.object({
  email: emailSchema,
});

/**
 * First login for an owner-provisioned account: prove possession of the single-use
 * invite token, choose a password, then sign in.
 */
export const setPasswordSchema = z.object({
  email: emailSchema,
  password: z.string().min(PASSWORD_MIN_LENGTH).max(200),
  inviteToken: z.string().trim().min(16).max(200),
});

/** Owner-only: provision a household member (password is set by the member on first login). */
export const createUserSchema = z.object({
  email: emailSchema,
  name: z.string().trim().max(80).optional(),
});

export const deleteAccountSchema = z.object({
  confirm: z.literal("DELETE"),
});

/** Owner-only: removing a household member is destructive, so it needs a literal confirm. */
export const deleteMemberSchema = z.object({
  confirm: z.literal("DELETE"),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
export type CreateSystemInput = z.infer<typeof createSystemSchema>;
export type UpdateSystemInput = z.infer<typeof updateSystemSchema>;
export type CreateCropInput = z.infer<typeof createCropSchema>;
export type UpdateCropInput = z.infer<typeof updateCropSchema>;
export type CreateBatchInput = z.infer<typeof createBatchSchema>;
export type AdvanceStageInput = z.infer<typeof advanceStageSchema>;
export type AbTopUpInput = z.infer<typeof abTopUpSchema>;
export type NoteInput = z.infer<typeof noteSchema>;
export type HarvestInput = z.infer<typeof harvestSchema>;
export type UpdateBatchInput = z.infer<typeof updateBatchSchema>;
export type StartNurseryInput = z.infer<typeof startNurserySchema>;
export type CancelBatchInput = z.infer<typeof cancelBatchSchema>;
export type AiScanResultInput = z.infer<typeof aiScanResultSchema>;
export type SubscribeInput = z.infer<typeof subscribeSchema>;
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
export type IdentifyInput = z.infer<typeof identifySchema>;
export type SetPasswordInput = z.infer<typeof setPasswordSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type DeleteMemberInput = z.infer<typeof deleteMemberSchema>;

/** Map-friendly labels used by the UI for the three task kinds. */
export const TASK_KINDS = ["germinate", "ab_topup", "harvest"] as const;
