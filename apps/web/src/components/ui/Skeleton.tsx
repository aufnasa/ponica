import type { CSSProperties } from "react";
import { useTranslation } from "@/lib/i18n";
import { cx, type TestIdProps } from "./cx";

export interface SkeletonProps extends TestIdProps {
  /** Number of text bars. */
  lines?: number;
  /** Height of each bar (defaults to the body text line box). */
  height?: string;
  /** Force one width for every bar; otherwise the bars follow a text rhythm. */
  width?: string;
  /** Corner language: text bars are softly rounded, blocks carry a card radius, pills are full. */
  shape?: "text" | "block" | "pill";
  className?: string;
}

/** Widths mimic ragged text: first lines full, last lines short. */
const LINE_WIDTHS = ["100%", "92%", "84%", "72%", "58%"];
/** Small cascade so stacked bars breathe instead of pulsing as one slab. */
const STAGGER_MS = 90;

/**
 * Quiet loading placeholder in the surface language. Keeps the shared
 * `.skeleton` / `.skeleton-line` class names because the QA harness waits for
 * those selectors to disappear before auditing a page.
 */
export function Skeleton({
  lines = 3,
  height = "0.875rem",
  width,
  shape = "text",
  className,
  ...rest
}: SkeletonProps) {
  const { t } = useTranslation();
  return (
    <div
      className={cx("skeleton", className)}
      role="status"
      aria-label={t("a11y.loading")}
      aria-busy="true"
      data-testid={rest["data-testid"]}
    >
      {Array.from({ length: Math.max(1, lines) }, (_, index) => (
        <span
          key={index}
          className={cx("skeleton-line", shape !== "text" && `skeleton-line--${shape}`)}
          style={
            {
              height,
              width: width ?? LINE_WIDTHS[index % LINE_WIDTHS.length],
              "--skeleton-delay": `${Math.min(index, 5) * STAGGER_MS}ms`,
            } as CSSProperties
          }
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

export interface SkeletonRowsProps extends TestIdProps {
  /** Number of list rows. */
  rows?: number;
  /** Show the leading 40 px icon tile (match lists that carry one). */
  tile?: boolean;
  /** Show the trailing figure column (match metric rows). */
  figure?: boolean;
  className?: string;
}

const ROW_TITLE_WIDTHS = ["62%", "74%", "56%", "68%"];
const ROW_SUB_WIDTHS = ["42%", "36%", "48%", "34%"];

/**
 * List placeholder that follows the `.row` anatomy — optional icon tile, two
 * text lines, optional trailing figure — so a data list keeps its height
 * instead of collapsing into bare text bars.
 */
export function SkeletonRows({
  rows = 3,
  tile = true,
  figure = true,
  className,
  ...rest
}: SkeletonRowsProps) {
  const { t } = useTranslation();
  return (
    <div
      className={cx("skeleton", "skeleton-rows", className)}
      role="status"
      aria-label={t("a11y.loading")}
      aria-busy="true"
      data-testid={rest["data-testid"]}
    >
      {Array.from({ length: Math.max(1, rows) }, (_, index) => (
        <div className="skeleton-row" key={index} aria-hidden="true">
          {tile ? (
            <span
              className="skeleton-line skeleton-row-tile"
              style={{ "--skeleton-delay": `${index * STAGGER_MS}ms` } as CSSProperties}
            />
          ) : null}
          <span className="skeleton-row-text">
            <span
              className="skeleton-line"
              style={
                {
                  width: ROW_TITLE_WIDTHS[index % ROW_TITLE_WIDTHS.length],
                  "--skeleton-delay": `${index * STAGGER_MS}ms`,
                } as CSSProperties
              }
            />
            <span
              className="skeleton-line skeleton-row-sub"
              style={
                {
                  width: ROW_SUB_WIDTHS[index % ROW_SUB_WIDTHS.length],
                  "--skeleton-delay": `${index * STAGGER_MS + STAGGER_MS}ms`,
                } as CSSProperties
              }
            />
          </span>
          {figure ? (
            <span className="skeleton-row-figure">
              <span
                className="skeleton-line skeleton-row-value"
                style={{ "--skeleton-delay": `${index * STAGGER_MS}ms` } as CSSProperties}
              />
              <span
                className="skeleton-line skeleton-row-note"
                style={{ "--skeleton-delay": `${index * STAGGER_MS + STAGGER_MS}ms` } as CSSProperties}
              />
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
