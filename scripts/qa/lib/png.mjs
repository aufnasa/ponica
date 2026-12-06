/**
 * Tiny PNG utilities (no image library needed).
 *
 * - `readPngSize` verifies icon/screenshot dimensions with exact evidence.
 * - `makePng` encodes a real PNG for the AI-scan upload proof; the scan flow runs a
 *   canvas compression step, so the file must decode as a genuine image.
 */
import zlib from "node:zlib";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function readPngSize(buf) {
  if (!buf || buf.length < 24) return null;
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height) return null;
  return { width, height };
}

export function isPng(buf) {
  return Boolean(buf && buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE));
}

/* ------------------------------- encoding -------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

/**
 * Encode an RGB PNG.
 * @param {number} width
 * @param {number} height
 * @param {(x:number,y:number)=>[number,number,number]} pixel
 */
export function makePng(width, height, pixel) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      const offset = rowStart + 1 + x * 3;
      raw[offset] = r & 0xff;
      raw[offset + 1] = g & 0xff;
      raw[offset + 2] = b & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A plausible "leaf photo" for the mock AI scan: green gradient with leaf blobs. */
export function makeLeafPhotoPng(width = 1024, height = 768) {
  const blobs = [
    { x: width * 0.32, y: height * 0.38, r: width * 0.22, leaf: true },
    { x: width * 0.62, y: height * 0.55, r: width * 0.18, leaf: true },
    { x: width * 0.75, y: height * 0.28, r: width * 0.14, leaf: false },
  ];
  return makePng(width, height, (x, y) => {
    const dx = x / width;
    const dy = y / height;
    let r = 34 + dx * 26;
    let g = 88 + dy * 48;
    let b = 40 + dx * 18;
    for (const blob of blobs) {
      const dist = Math.hypot(x - blob.x, y - blob.y) / blob.r;
      if (dist < 1) {
        const weight = 1 - dist * dist;
        if (blob.leaf) {
          r += 34 * weight;
          g += 74 * weight;
          b += 24 * weight;
        } else {
          r += 58 * weight;
          g += 52 * weight;
          b += 18 * weight;
        }
      }
    }
    return [Math.min(255, r), Math.min(255, g), Math.min(255, b)];
  });
}
