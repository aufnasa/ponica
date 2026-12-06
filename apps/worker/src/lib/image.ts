/**
 * Upload validation for AI-scan photos: the declared MIME type must be one of the
 * accepted web formats AND the bytes must sniff as that format. Phone HEIC uploads are
 * rejected with UNSUPPORTED_IMAGE (the PWA converts to JPEG/WebP before upload).
 */
export const ALLOWED_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const MAX_SCAN_IMAGE_BYTES = 2 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP_RIFF = [0x52, 0x49, 0x46, 0x46]; // "RIFF"
const WEBP_TAG = [0x57, 0x45, 0x42, 0x50]; // "WEBP"

export function isAllowedImageMime(mime: string | null | undefined): mime is AllowedImageMime {
  if (!mime) return false;
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mime.toLowerCase());
}

/** Detect the real container type from the leading bytes. */
export function sniffImageType(bytes: Uint8Array): AllowedImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 8 && PNG_SIGNATURE.every((value, index) => bytes[index] === value)) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    WEBP_RIFF.every((value, index) => bytes[index] === value) &&
    WEBP_TAG.every((value, index) => bytes[8 + index] === value)
  ) {
    return "image/webp";
  }
  return null;
}

export function extensionForImageMime(mime: AllowedImageMime): "jpg" | "png" | "webp" {
  switch (mime) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
  }
}

/**
 * Key layout from api-contract: `photos/{userId}/{batchId}/{timestamp}.{ext}`.
 * Returned `photoUrl` becomes `/api/photos/<key>` and the GET route enforces the
 * `photos/{sessionUserId}/` prefix.
 */
export function buildPhotoKey(
  userId: string,
  batchId: string,
  now: number,
  ext: "jpg" | "png" | "webp",
): string {
  const unique = crypto.randomUUID().slice(0, 8);
  return `photos/${userId}/${batchId}/${now}-${unique}.${ext}`;
}
