import { index, integer, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

/**
 * Drizzle mapping of the hand-written SQL schema in `src/db/migrations/0001_init.sql`.
 * Queries in `src/db/queries.ts` use these tables for typed access; migrations remain the
 * source of truth for the deployed schema.
 */

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name"),
    /** Empty string ("" ) is the sentinel for an invited member who has not set a password. */
    passwordHash: text("password_hash").notNull(),
    isOwner: integer("is_owner", { mode: "boolean" }).notNull().default(false),
    /** Owner account id that scopes the shared household data. */
    householdId: text("household_id"),
    /** SHA-256 of the single-use invite token; null once the account is claimed. */
    inviteTokenHash: text("invite_token_hash"),
    /** Epoch ms after which the invite token can no longer be claimed. */
    inviteExpiresAt: integer("invite_expires_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_users_email").on(table.email),
    index("idx_users_household").on(table.householdId),
  ],
);

export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [
    index("idx_sessions_user").on(table.userId),
    index("idx_sessions_expires").on(table.expiresAt),
  ],
);

/**
 * Legacy key/value table from the pre-household auth model. Kept so existing D1
 * databases keep their migration history intact; the Worker no longer reads or writes
 * it (sign-ups are closed by the account model itself: only 0 users may sign up).
 */
export const appConfig = sqliteTable("app_config", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const userSettings = sqliteTable("user_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  language: text("language").notNull().default("ms"),
  theme: text("theme").notNull().default("system"),
  pushGerminate: integer("push_germinate", { mode: "boolean" }).notNull().default(true),
  pushAb: integer("push_ab", { mode: "boolean" }).notNull().default(true),
  pushHarvest: integer("push_harvest", { mode: "boolean" }).notNull().default(true),
  updatedAt: integer("updated_at").notNull(),
});

export const hydroSystems = sqliteTable(
  "hydro_systems",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    method: text("method").notNull(),
    totalSlots: integer("total_slots").notNull(),
    defaultAbIntervalDays: integer("default_ab_interval_days").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("idx_hydro_systems_user").on(table.userId)],
);

export const crops = sqliteTable(
  "crops",
  {
    id: text("id").primaryKey(),
    /** NULL for built-in presets. */
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    nameEn: text("name_en").notNull(),
    nameMs: text("name_ms").notNull(),
    isPreset: integer("is_preset", { mode: "boolean" }).notNull().default(false),
    germinationDays: integer("germination_days").notNull(),
    seedlingDays: integer("seedling_days").notNull(),
    vegetativeDays: integer("vegetative_days").notNull(),
    abIntervalDays: integer("ab_interval_days").notNull(),
    notesEn: text("notes_en"),
    notesMs: text("notes_ms"),
    tone: text("tone").notNull().default("leaf"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("idx_crops_user").on(table.userId)],
);

export const batches = sqliteTable(
  "batches",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    systemId: text("system_id")
      .notNull()
      .references(() => hydroSystems.id, { onDelete: "cascade" }),
    cropId: text("crop_id")
      .notNull()
      .references(() => crops.id),
    nextCropId: text("next_crop_id").references(() => crops.id, { onDelete: "set null" }),
    slotsUsed: integer("slots_used").notNull(),
    stage: text("stage").notNull(),
    status: text("status").notNull(),
    startedAt: integer("started_at").notNull(),
    transplantedAt: integer("transplanted_at"),
    stageChangedAt: integer("stage_changed_at").notNull(),
    expectedHarvestAt: integer("expected_harvest_at").notNull(),
    nextGerminateAt: integer("next_germinate_at"),
    nextAbDueAt: integer("next_ab_due_at"),
    parentBatchId: text("parent_batch_id").references((): AnySQLiteColumn => batches.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_batches_user").on(table.userId),
    index("idx_batches_system").on(table.systemId),
    index("idx_batches_parent").on(table.parentBatchId),
    index("idx_batches_status").on(table.status),
  ],
);

export const batchLogs = sqliteTable(
  "batch_logs",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    logType: text("log_type").notNull(),
    note: text("note"),
    photoR2Key: text("photo_r2_key"),
    aiHealthStatus: text("ai_health_status"),
    aiRawJson: text("ai_raw_json"),
    amountMl: integer("amount_ml"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("idx_batch_logs_batch").on(table.batchId, table.createdAt),
    index("idx_batch_logs_user").on(table.userId, table.createdAt),
  ],
);

/** Fixed-window attempt counters (single-statement UPSERT keeps them atomic). */
export const rateLimits = sqliteTable("rate_limits", {
  bucket: text("bucket").primaryKey(),
  count: integer("count").notNull(),
  windowEnd: integer("window_end").notNull(),
});

/** Security audit trail for auth, membership and destructive account events. */
export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id"),
    event: text("event").notNull(),
    detail: text("detail"),
    ip: text("ip"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("idx_audit_events_user").on(table.userId),
    index("idx_audit_events_created").on(table.createdAt),
  ],
);

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    locale: text("locale").notNull().default("ms"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_push_subscriptions_endpoint").on(table.endpoint),
    index("idx_push_subscriptions_user").on(table.userId),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type AppConfigRow = typeof appConfig.$inferSelect;
export type UserSettingsRow = typeof userSettings.$inferSelect;
export type HydroSystemRow = typeof hydroSystems.$inferSelect;
export type CropRow = typeof crops.$inferSelect;
export type BatchRow = typeof batches.$inferSelect;
export type BatchLogRow = typeof batchLogs.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type RateLimitRow = typeof rateLimits.$inferSelect;
export type AuditEventRow = typeof auditEvents.$inferSelect;

export type NewUserRow = typeof users.$inferInsert;
export type NewBatchRow = typeof batches.$inferInsert;
export type NewBatchLogRow = typeof batchLogs.$inferInsert;
export type NewCropRow = typeof crops.$inferInsert;
export type NewHydroSystemRow = typeof hydroSystems.$inferInsert;
export type NewPushSubscriptionRow = typeof pushSubscriptions.$inferInsert;
