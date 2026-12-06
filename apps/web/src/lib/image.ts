/**
 * Client-side image compression for AI scans and photo previews.
 * Longest edge ≤ 1024 px, WebP at quality 0.8 with a JPEG fallback, decode via
 * `createImageBitmap` so EXIF orientation is applied before drawing.
 */

export const MAX_IMAGE_EDGE = 1024;
export const IMAGE_QUALITY = 0.8;

export interface CompressedImage {
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  type: string;
}

export interface CompressImageOptions {
  maxEdge?: number;
  quality?: number;
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  dispose(): void;
}

const UNSUPPORTED_IMAGE = "This image could not be read.";

function fitDimensions(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width: Math.max(1, width), height: Math.max(1, height) };
  const scale = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function decode(file: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        dispose: () => bitmap.close(),
      };
    } catch {
      /* fall through to <img> decoding (older Safari) */
    }
  }
  if (typeof document === "undefined") throw new Error(UNSUPPORTED_IMAGE);
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.decoding = "async";
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(UNSUPPORTED_IMAGE));
      image.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      dispose: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

export async function compressImage(
  file: File | Blob,
  options?: CompressImageOptions,
): Promise<CompressedImage> {
  if (typeof document === "undefined") throw new Error(UNSUPPORTED_IMAGE);
  const maxEdge = options?.maxEdge ?? MAX_IMAGE_EDGE;
  const quality = options?.quality ?? IMAGE_QUALITY;

  const decoded = await decode(file);
  try {
    const target = fitDimensions(decoded.width, decoded.height, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(UNSUPPORTED_IMAGE);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(decoded.source, 0, 0, target.width, target.height);

    let blob = await canvasToBlob(canvas, "image/webp", quality);
    // Some browsers silently fall back to PNG when WebP encoding is unsupported.
    if (!blob || blob.type !== "image/webp") {
      blob = await canvasToBlob(canvas, "image/jpeg", quality);
    }
    if (!blob) throw new Error(UNSUPPORTED_IMAGE);

    return {
      blob,
      previewUrl: URL.createObjectURL(blob),
      width: target.width,
      height: target.height,
      type: blob.type,
    };
  } finally {
    decoded.dispose();
  }
}

export function revokePreviewUrl(url: string): void {
  if (!url) return;
  URL.revokeObjectURL(url);
}
