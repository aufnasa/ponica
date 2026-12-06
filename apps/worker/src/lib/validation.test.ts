import { describe, expect, it } from "vitest";
import { isUuid, optionalClientId } from "./validation.js";

describe("optionalClientId", () => {
  it("accepts a valid UUID string used for offline-safe replays", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    expect(optionalClientId({ clientId: id })).toBe(id);
  });

  it("ignores missing, malformed and non-string values", () => {
    expect(optionalClientId({})).toBeUndefined();
    expect(optionalClientId(null)).toBeUndefined();
    expect(optionalClientId("string body")).toBeUndefined();
    expect(optionalClientId({ clientId: "not-a-uuid" })).toBeUndefined();
    expect(optionalClientId({ clientId: 42 })).toBeUndefined();
    expect(optionalClientId({ clientId: "" })).toBeUndefined();
  });

  it("validates UUIDs independently", () => {
    expect(isUuid("AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
  });
});
