#!/usr/bin/env node
/**
 * Ponica brand assets — "the slot and the sprout".
 *
 * One 512-unit geometry, two optical cuts:
 *   full    — the four-corner frame + net pot + sprout; 96 px and above.
 *   compact — net pot + sprout, heavier, no frame and no pot slots; 16–48 px.
 *
 * The SVG masters in apps/web/public/icons are the source of truth for the public
 * assets; raster PWA icons are generated from the same paths here. Never hand-edit
 * the PNGs.
 *
 *   node scripts/generate-icons.mjs      # or: pnpm icons
 *
 * Outputs: apps/web/public/icons/{favicon.svg,brand-tile.svg,brand-tile-64.svg,
 *          brand-mark.svg,brand-mark-light.svg,brand-compact.svg,
 *          icon-192.png,icon-512.png,maskable-192.png,maskable-512.png,
 *          apple-touch-icon.png,favicon-32.png}
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "apps/web/public/icons");

// brand roles (src/styles/tokens.css): forest field, paper frame/pot,
// jade-bright plant. Amber is the wordmark's focus period, never the plant.
const INK = "#1d5a43"; // --brand-forest
const CANVAS = "#f7f4ea"; // --brand-paper
const LEAF = "#2fbf93"; // --jade-bright

// The locked 512-unit geometry. Keep these paths in sync with BrandMark.tsx.
const FRAME = "M112 204V112h92M308 112h92v92M400 308v92h-92M204 400h-92v-92";
const STEM = "M238 360L238 300C240 285 254 268 273 252L299 252C284 270 272 288 274 300L274 360Z";
const LEAF_LATERAL = "M274 275C238 245 190 230 158 238C186 270 226 295 262 303Z";
const LEAF_TERMINAL = "M268 262C252 215 294 166 319 145C390 186 340 238 292 262Z";
const POT_RIM = "M192 300H320V312H192Z";
const POT_CUP = "M199 312H313L302 376Q300 382 294 382H218Q212 382 210 376Z";
const POT_SLOTS =
  " M218 336a6 6 0 0 1 12 0v20a6 6 0 0 1 -12 0Z" +
  " M250 338a6 6 0 0 1 12 0v18a6 6 0 0 1 -12 0Z" +
  " M282 336a6 6 0 0 1 12 0v20a6 6 0 0 1 -12 0Z";

/** Full mark: frame + pot + sprout. Monochrome when frame/pot/leaf are the same. */
function fullMark({ frame = INK, pot = frame, leaf = INK, slots = true } = {}) {
  return `
    <path d="${FRAME}" fill="none" stroke="${frame}" stroke-width="36" stroke-linecap="square"/>
    <path d="${STEM}" fill="none" stroke="${leaf}" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${LEAF_LATERAL}" fill="${leaf}"/>
    <path d="${LEAF_TERMINAL}" fill="${leaf}"/>
    <path fill-rule="evenodd" d="${POT_RIM} ${POT_CUP}${slots ? POT_SLOTS : ""}" fill="${pot}"/>`;
}

/** Compact mark: pot + sprout only, no frame, no slot knock-outs. */
function compactMark({ pot = INK, leaf = INK } = {}) {
  return `
    <path d="${STEM}" fill="none" stroke="${leaf}" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${LEAF_LATERAL}" fill="${leaf}"/>
    <path d="${LEAF_TERMINAL}" fill="${leaf}"/>
    <path fill-rule="evenodd" d="${POT_RIM} ${POT_CUP}" fill="${pot}"/>`;
}

/** Full-cut tile on the forest field: frame and pot paper, plant jade. */
const fullTileSvg = ({ radius = 112, bg = INK, fg = CANVAS, leaf = LEAF } = {}) => `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${radius}" fill="${bg}"/>
  <g transform="translate(51.2 51.2) scale(0.8)">
    ${fullMark({ frame: fg, pot: fg, leaf })}
  </g>
</svg>`;

/** Compact-cut tile for 16–48 px: no frame, no slots, mark at 56/64. */
const compactTileSvg = ({ radius = 14, bg = INK, fg = CANVAS, leaf = LEAF } = {}) => `
<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="${radius}" fill="${bg}"/>
  <g transform="translate(4 4) scale(0.2121212121) translate(-124 -131)">
    ${compactMark({ pot: fg, leaf })}
  </g>
</svg>`;

/** Full-bleed maskable tile: full cut inside the 80% safe circle. */
const maskableSvg = () => `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${INK}"/>
  <g transform="translate(108.8 108.8) scale(0.575)">
    ${fullMark({ frame: CANVAS, pot: CANVAS, leaf: LEAF })}
  </g>
</svg>`;

/** Monochrome full master on 512; `currentColor` lets the surface decide. */
const plainFullSvg = (color) => `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" fill="none">
  ${fullMark({ frame: color, pot: color, leaf: color })}
</svg>`;

/** Monochrome compact master on its 264-unit crop. */
const plainCompactSvg = (color) => `
<svg xmlns="http://www.w3.org/2000/svg" width="264" height="264" viewBox="124 131 264 264" fill="none">
  ${compactMark({ pot: color, leaf: color })}
</svg>`;

async function writePng(svg, file, size) {
  await sharp(Buffer.from(svg)).resize(size, size).png({ compressionLevel: 9 }).toFile(path.join(outDir, file));
}

async function main() {
  await mkdir(outDir, { recursive: true });

  // SVG masters
  await writeFile(path.join(outDir, "brand-mark.svg"), plainFullSvg("currentColor"), "utf8");
  await writeFile(path.join(outDir, "brand-mark-light.svg"), plainFullSvg(CANVAS), "utf8");
  await writeFile(path.join(outDir, "brand-compact.svg"), plainCompactSvg("currentColor"), "utf8");
  await writeFile(path.join(outDir, "brand-tile.svg"), compactTileSvg({ radius: 14 }), "utf8");
  await writeFile(path.join(outDir, "brand-tile-64.svg"), compactTileSvg({ radius: 14 }), "utf8");
  await writeFile(path.join(outDir, "favicon.svg"), compactTileSvg({ radius: 14 }), "utf8");

  // Raster install icons: full cut at 96+; compact at 32.
  await writePng(fullTileSvg({ radius: 112 }), "icon-192.png", 192);
  await writePng(fullTileSvg({ radius: 112 }), "icon-512.png", 512);
  await writePng(maskableSvg(), "maskable-192.png", 192);
  await writePng(maskableSvg(), "maskable-512.png", 512);
  await writePng(fullTileSvg({ radius: 80 }), "apple-touch-icon.png", 180);
  await writePng(compactTileSvg({ radius: 8 }), "favicon-32.png", 32);

  await writeFile(
    path.join(outDir, "README.md"),
    `# Ponica icons

Generated by \`scripts/generate-icons.mjs\` from one 512-unit mark. Do not hand-edit the PNGs.

Two optical cuts:

- **Full** — the four-corner frame + net pot + sprout, with three pot slots. Use at 96 px and above:
  \`icon-192.png\`, \`icon-512.png\`, \`maskable-*.png\`, \`apple-touch-icon.png\`,
  \`brand-mark.svg\`, \`brand-mark-light.svg\`.
- **Compact** — net pot + sprout, heavier, no frame and no pot slots. Use at 16–48 px:
  \`favicon.svg\`, \`favicon-32.png\`, \`brand-tile.svg\`, \`brand-tile-64.svg\`,
  \`brand-compact.svg\`, and the in-app 2.25 rem / 2 rem tiles.

Tile field \`#1d5a43\` (\`--brand-forest\`), frame and pot \`#f7f4ea\` (\`--brand-paper\`), plant
\`#2fbf93\` (\`--jade-bright\`). The monochrome masters are \`currentColor\`; the wordmark period,
not the plant, is the amber focus point.
`,
    "utf8",
  );

  console.log(`icons written to ${path.relative(root, outDir)}`);
}

await main();
