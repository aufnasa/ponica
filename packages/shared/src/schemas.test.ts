import { describe, expect, it } from "vitest";
import {
  abTopUpSchema,
  advanceStageSchema,
  aiScanResultSchema,
  createBatchSchema,
  createCropSchema,
  createSystemSchema,
  createUserSchema,
  deleteAccountSchema,
  identifySchema,
  setPasswordSchema,
  signInSchema,
  signUpSchema,
  subscribeSchema,
  updateSettingsSchema,
} from "./schemas.js";

describe("auth schemas", () => {
  it("normalises emails and enforces the password floor", () => {
    const parsed = signUpSchema.parse({ email: "  Grower@Example.COM ", password: "longenough12" });
    expect(parsed.email).toBe("grower@example.com");
    expect(signUpSchema.safeParse({ email: "not-an-email", password: "longenough12" }).success).toBe(false);
    expect(signUpSchema.safeParse({ email: "a@b.co", password: "short" }).success).toBe(false);
  });

  it("requires a password on sign-in (any stored password is hashed server-side)", () => {
    expect(signInSchema.safeParse({ email: "a@b.co", password: "x" }).success).toBe(true);
    expect(signInSchema.safeParse({ email: "a@b.co", password: "" }).success).toBe(false);
  });
});

describe("system schemas", () => {
  it("accepts a sane system and rejects bad slot counts", () => {
    expect(
      createSystemSchema.parse({ name: "Rak Balkoni", method: "kratky", totalSlots: 6 }).totalSlots,
    ).toBe(6);
    expect(createSystemSchema.safeParse({ name: "Rak", method: "aquaponics", totalSlots: 6 }).success).toBe(false);
    expect(createSystemSchema.safeParse({ name: "Rak", method: "dwc", totalSlots: 0 }).success).toBe(false);
    expect(createSystemSchema.safeParse({ name: "   ", method: "dwc", totalSlots: 4 }).success).toBe(false);
  });
});

describe("crop schemas", () => {
  const base = {
    nameEn: "Thai Basil",
    nameMs: "Selasih",
    germinationDays: 5,
    seedlingDays: 10,
    vegetativeDays: 25,
    abIntervalDays: 7,
  };

  it("accepts a custom crop", () => {
    expect(createCropSchema.parse(base).nameMs).toBe("Selasih");
  });

  it("caps the total grow length at 365 days", () => {
    const tooLong = { ...base, vegetativeDays: 360 };
    const result = createCropSchema.safeParse(tooLong);
    expect(result.success).toBe(false);
  });

  it("requires both language names", () => {
    expect(createCropSchema.safeParse({ ...base, nameMs: "" }).success).toBe(false);
  });
});

describe("batch schemas", () => {
  it("accepts a batch with a past start date and rejects malformed ids", () => {
    const parsed = createBatchSchema.parse({
      systemId: "3f0c3c0e-6a1a-4d5f-9c2e-8b9e2f6a7d10",
      cropId: "kangkung",
      slotsUsed: 2,
      startedAt: Date.parse("2026-11-01T00:00:00+08:00"),
    });
    expect(parsed.slotsUsed).toBe(2);
    expect(
      createBatchSchema.safeParse({
        systemId: "nope",
        cropId: "kangkung",
        slotsUsed: 2,
      }).success,
    ).toBe(false);
  });

  it("only accepts stage targets from the shared stage enum", () => {
    expect(advanceStageSchema.safeParse({ stage: "vegetative" }).success).toBe(true);
    expect(advanceStageSchema.safeParse({ stage: "flowering" }).success).toBe(false);
    expect(advanceStageSchema.safeParse({ stage: "seedling", clientId: crypto.randomUUID() }).success).toBe(true);
  });

  it("limits top-up amounts and note length", () => {
    expect(abTopUpSchema.safeParse({ amountMl: 500 }).success).toBe(true);
    expect(abTopUpSchema.safeParse({ amountMl: 0 }).success).toBe(false);
    expect(abTopUpSchema.safeParse({ note: "x".repeat(301) }).success).toBe(false);
  });
});

describe("AI scan schema", () => {
  const valid = {
    health_status: "needs_attention",
    estimated_stage: "vegetative",
    issues_detected: ["slight yellowing on lower leaves"],
    recommended_action: "Top up AB nutrient solution and check light exposure.",
    summary: "Mild nutrient deficiency signs.",
  };

  it("accepts the documented JSON contract", () => {
    expect(aiScanResultSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects a harvested estimate, unknown health values and too many issues", () => {
    expect(aiScanResultSchema.safeParse({ ...valid, estimated_stage: "harvested" }).success).toBe(false);
    expect(aiScanResultSchema.safeParse({ ...valid, health_status: "ok" }).success).toBe(false);
    expect(
      aiScanResultSchema.safeParse({ ...valid, issues_detected: Array.from({ length: 7 }, (_, i) => `issue ${i}`) })
        .success,
    ).toBe(false);
  });
});

describe("push and settings schemas", () => {
  it("validates a subscription payload", () => {
    expect(
      subscribeSchema.safeParse({
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: "key", auth: "secret" },
        locale: "ms",
      }).success,
    ).toBe(true);
    expect(
      subscribeSchema.safeParse({
        endpoint: "not-a-url",
        keys: { p256dh: "key", auth: "secret" },
        locale: "ms",
      }).success,
    ).toBe(false);
  });

  it("accepts partial settings updates", () => {
    expect(updateSettingsSchema.safeParse({ language: "en" }).success).toBe(true);
    expect(updateSettingsSchema.safeParse({ theme: "sepia" }).success).toBe(false);
    expect(updateSettingsSchema.safeParse({ pushAb: false }).success).toBe(true);
  });

  it("identifies an existing account without accepting unknown fields as registration", () => {
    expect(identifySchema.safeParse({ email: "  Grower@Example.com " }).success).toBe(true);
    expect(identifySchema.safeParse({ email: "nope", password: "x" }).success).toBe(false);
  });

  it("requires a valid first-login password choice", () => {
    expect(
      setPasswordSchema.safeParse({
        email: "a@b.co",
        password: "longenough12",
        inviteToken: "invite-token-0123456789",
      }).success,
    ).toBe(true);
    expect(
      setPasswordSchema.safeParse({
        email: "a@b.co",
        password: "longenough12",
        inviteToken: "short",
      }).success,
    ).toBe(false);
    expect(setPasswordSchema.safeParse({ email: "a@b.co", password: "short", inviteToken: "invite-token-0123456789" }).success).toBe(false);
  });

  it("provisions a household member with an email and optional name", () => {
    expect(createUserSchema.safeParse({ email: "spouse@example.com" }).success).toBe(true);
    expect(createUserSchema.safeParse({ email: "spouse@example.com", name: "Aisyah" }).success).toBe(true);
    expect(createUserSchema.safeParse({ email: "nope" }).success).toBe(false);
  });

  it("requires the explicit DELETE confirmation for account deletion", () => {
    expect(deleteAccountSchema.safeParse({ confirm: "DELETE" }).success).toBe(true);
    expect(deleteAccountSchema.safeParse({ confirm: "delete" }).success).toBe(false);
  });
});
