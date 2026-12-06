/**
 * Ponica brand mark — the compact cut: a net pot with a two-leaf sprout.
 *
 * The full mark (the four-corner frame + pot + sprout) is the 96 px-and-up master in
 * `apps/web/public/icons/brand-mark.svg` and `scripts/generate-icons.mjs`. At the
 * in-app sizes (2.25 rem in the sidebar/auth card, 2 rem in the mobile top bar) the
 * frame collapses into four heavy corners, so the shell uses this compact crop:
 * pot and sprout only, heavier, no frame and no pot slots.
 *
 * The tile carries the colour (`--brand-forest` field, `--brand-paper` pot). The
 * leaves and stem are `--jade-bright` on the forest field; the amber focus is the
 * wordmark period, never the plant.
 */

const STEM = "M238 360L238 300C240 285 254 268 273 252L299 252C284 270 272 288 274 300L274 360Z";
const LEAF_LATERAL = "M274 275C238 245 190 230 158 238C186 270 226 295 262 303Z";
const LEAF_TERMINAL = "M268 262C252 215 294 166 319 145C390 186 340 238 292 262Z";
const POT = "M192 300H320V312H192Z M199 312H313L302 376Q300 382 294 382H218Q212 382 210 376Z";

export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={`brand-mark${className ? ` ${className}` : ""}`} aria-hidden="true">
      <svg viewBox="124 131 264 264" fill="none" xmlns="http://www.w3.org/2000/svg" focusable="false">
        <path
          className="brand-mark-stem"
          d={STEM}
          fill="none"
          strokeWidth="36"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path className="brand-mark-leaf" d={LEAF_LATERAL} />
        <path className="brand-mark-leaf" d={LEAF_TERMINAL} />
        <path d={POT} fill="currentColor" />
      </svg>
    </span>
  );
}

/**
 * Lowercase product wordmark. The trailing period is the "focus point" and is
 * always amber; prose and page titles use the capitalised `Ponica`.
 */
export function BrandWordmark({ className }: { className?: string }) {
  return (
    <span className={`brand-wordmark${className ? ` ${className}` : ""}`}>
      ponica
      <span className="brand-wordmark-dot" aria-hidden="true">
        .
      </span>
    </span>
  );
}
