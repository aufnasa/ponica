import { isValidElement, type ReactNode } from "react";
import { AppLink } from "./TextLink";
import { cx } from "./cx";
import { IconChevronRight } from "./icons";

export interface RowProps {
  as?: "button" | "link" | "div";
  to?: string;
  onClick?: () => void;
  /** Identity tile element (an `.icon-tile tone-*` / avatar supplied by the caller). */
  tile?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  note?: ReactNode;
  chevron?: boolean;
  className?: string;
  "data-testid"?: string;
  "aria-label"?: string;
}

const TILE_CLASS_RE = /\b(icon-tile|avatar|crop-icon)\b/;

/**
 * The row's first grid column is the identity tile itself (the shared pattern passes the
 * complete `.icon-tile`/`.avatar` element). A caller that hands over a bare
 * DOM node or plain content gets it wrapped in a neutral `.icon-tile`; a
 * component that renders its own tile (e.g. CropIcon) is rendered as-is so the
 * tile is never nested twice.
 */
function renderTile(tile: ReactNode): ReactNode {
  if (tile === undefined || tile === null || tile === false) return null;
  if (isValidElement(tile)) {
    const className = (tile.props as { className?: unknown }).className;
    const isDomElement = typeof tile.type === "string";
    if (!isDomElement || (typeof className === "string" && TILE_CLASS_RE.test(className))) {
      return tile;
    }
    return (
      <span className="icon-tile" aria-hidden="true">
        {tile}
      </span>
    );
  }
  return (
    <span className="icon-tile" aria-hidden="true">
      {tile}
    </span>
  );
}

/**
 * The list row: `.row` = identity tile -> `.row-text` (`.row-title`/`.row-sub`)
 * -> `.row-figure` (`.row-value`/`.row-note`) -> `.row-chevron`. Without a tile the
 * row uses `.row--bare`'s three columns.
 */
export function Row({
  as,
  to,
  onClick,
  tile,
  title,
  sub,
  value,
  note,
  chevron,
  className,
  ...rest
}: RowProps) {
  const kind = as ?? (to ? "link" : onClick ? "button" : "div");
  const showChevron = chevron ?? kind !== "div";
  const hasTile = tile !== undefined && tile !== null && tile !== false;

  const content = (
    <>
      {renderTile(tile)}
      <span className="row-text">
        <span className="row-title">{title}</span>
        {sub ? <span className="row-sub">{sub}</span> : null}
      </span>
      {value !== undefined || note !== undefined ? (
        <span className="row-figure">
          {value !== undefined ? <span className="row-value">{value}</span> : null}
          {note !== undefined ? <span className="row-note">{note}</span> : null}
        </span>
      ) : null}
      {showChevron ? (
        <span className="row-chevron" aria-hidden="true">
          <IconChevronRight size={16} />
        </span>
      ) : null}
    </>
  );

  if (kind === "link" && to) {
    return (
      <AppLink
        to={to}
        className={cx("row", !hasTile && "row--bare", className)}
        data-testid={rest["data-testid"]}
        aria-label={rest["aria-label"]}
      >
        {content}
      </AppLink>
    );
  }
  if (kind === "button") {
    return (
      <button
        type="button"
        className={cx("row", !hasTile && "row--bare", className)}
        onClick={onClick}
        data-testid={rest["data-testid"]}
        aria-label={rest["aria-label"]}
      >
        {content}
      </button>
    );
  }
  return (
    <div
      className={cx("row", !hasTile && "row--bare", className)}
      data-testid={rest["data-testid"]}
      aria-label={rest["aria-label"]}
    >
      {content}
    </div>
  );
}
