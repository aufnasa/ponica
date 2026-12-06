import { describe, expect, it } from "vitest";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_SCAN_IMAGE_BYTES,
  buildPhotoKey,
  extensionForImageMime,
  isAllowedImageMime,
  sniffImageType,
} from "./image.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
]);

describe("image upload validation", () => {
  it("sniffs the three supported formats from magic bytes", () => {
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(WEBP)).toBe("image/webp");
  });

  it("rejects unknown, truncated and mismatched bytes", () => {
    expect(sniffImageType(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBeNull();
    expect(sniffImageType(new Uint8Array([0x89, 0x50]))).toBeNull();
    // "RIFF" but not a "WEBP" tag (e.g. a WAV file).
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
    expect(sniffImageType(wav)).toBeNull();
    expect(sniffImageType(new Uint8Array([]))).toBeNull();
  });

  it("accepts only the documented MIME types case-insensitively", () => {
    expect(ALLOWED_IMAGE_MIME_TYPES).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(isAllowedImageMime("image/webp")).toBe(true);
    expect(isAllowedImageMime("IMAGE/JPEG")).toBe(true);
    expect(isAllowedImageMime("image/heic")).toBe(false);
    expect(isAllowedImageMime("application/pdf")).toBe(false);
    expect(isAllowedImageMime(null)).toBe(false);
  });

  it("maps formats to R2 key extensions", () => {
    expect(extensionForImageMime("image/jpeg")).toBe("jpg");
    expect(extensionForImageMime("image/png")).toBe("png");
    expect(extensionForImageMime("image/webp")).toBe("webp");
  });

  it("builds user-namespaced, collision-resistant photo keys", () => {
    const key = buildPhotoKey("user-1", "batch-9", 1_800_000_000_000, "webp");
    expect(key).toMatch(/^photos\/user-1\/batch-9\/1800000000000-[0-9a-f]{8}\.webp$/);
    const other = buildPhotoKey("user-1", "batch-9", 1_800_000_000_000, "webp");
    expect(other).not.toBe(key);
  });

  it("documents the 2 MB client-side cap", () => {
    expect(MAX_SCAN_IMAGE_BYTES).toBe(2 * 1024 * 1024);
  });
});
