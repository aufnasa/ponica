import type { CropRef } from "@ponica/shared";
import { DAY_MS, cropName } from "@ponica/shared";
import { useLocale, useTranslation } from "@/lib/i18n";
import { formatDate, formatDateShort } from "@/lib/format";
import { cx, type TestIdProps } from "../ui/cx";
import { IconChevronRight } from "../ui/icons";

type TimelineWindow = { start: number; end: number };

interface Bar {
  left: number;
  width: number;
}

export interface OverlapTimelineProps extends TestIdProps {
  current: { crop: CropRef; startAt: number; harvestAt: number };
  next?: { crop: CropRef; germinateAt: number; harvestAt: number } | null;
  now?: number;
  variant?: "preview" | "full";
  onViewFull?(): void;
  className?: string;
}

function previewWindow(currentHarvestAt: number, now: number): TimelineWindow {
  if (now >= currentHarvestAt) {
    return { start: now - 20 * DAY_MS, end: now + 10 * DAY_MS };
  }
  if (currentHarvestAt - now > 24 * DAY_MS) {
    return { start: now - 6 * DAY_MS, end: now + 24 * DAY_MS };
  }
  return { start: currentHarvestAt - 21 * DAY_MS, end: currentHarvestAt + 9 * DAY_MS };
}

function fullWindow(
  current: { startAt: number; harvestAt: number },
  next: { germinateAt: number; harvestAt: number } | null,
  now: number,
): TimelineWindow {
  const starts = [current.startAt, now];
  const ends = [current.harvestAt, now];
  if (next) {
    starts.push(next.germinateAt);
    ends.push(next.harvestAt);
  }
  const start = Math.min(...starts) - 2 * DAY_MS;
  let end = Math.max(...ends) + 2 * DAY_MS;
  if (end - start < 5 * DAY_MS) end = start + 5 * DAY_MS;
  return { start, end };
}

function barGeometry(start: number, end: number, window: TimelineWindow): Bar | null {
  const span = window.end - window.start;
  if (span <= 0 || end <= start) return null;
  const visibleStart = Math.max(start, window.start);
  const visibleEnd = Math.min(end, window.end);
  if (visibleEnd <= visibleStart) return null;
  return {
    left: ((visibleStart - window.start) / span) * 100,
    width: Math.max(((visibleEnd - visibleStart) / span) * 100, 1.6),
  };
}

function markerPercent(ts: number, window: TimelineWindow): number | null {
  if (ts < window.start || ts > window.end) return null;
  return ((ts - window.start) / (window.end - window.start)) * 100;
}

/**
 * Signature Zero-Gap overlap timeline: `Sistem` and `Semaian` lanes on one date axis,
 * a today marker and a transplant connector. The chart is `aria-hidden`; the text
 * summary below carries the same dates. Nothing here scrolls horizontally.
 */
export function OverlapTimeline({
  current,
  next = null,
  now = Date.now(),
  variant = "full",
  onViewFull,
  className,
  ...rest
}: OverlapTimelineProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const window =
    variant === "preview"
      ? previewWindow(current.harvestAt, now)
      : fullWindow(current, next ?? null, now);

  const systemBar = barGeometry(current.startAt, current.harvestAt, window);
  const nurseryBar = next
    ? barGeometry(next.germinateAt, next.harvestAt, window)
    : null;
  const todayPercent = markerPercent(now, window);
  const transplantPercent = markerPercent(current.harvestAt, window);

  const summary = next
    ? t("timeline.summary", {
        crop: cropName(current.crop, locale),
        planted: formatDate(current.startAt, locale),
        harvested: formatDate(current.harvestAt, locale),
        nextCrop: cropName(next.crop, locale),
        germinate: formatDate(next.germinateAt, locale),
        transplant: formatDate(current.harvestAt, locale),
      })
    : t("timeline.summaryNoNext", {
        crop: cropName(current.crop, locale),
        planted: formatDate(current.startAt, locale),
        harvested: formatDate(current.harvestAt, locale),
      });

  return (
    <div
      className={cx("overlap-timeline", className)}
      data-testid={rest["data-testid"] ?? "overlap-timeline"}
      data-variant={variant}
    >
      <div className="tl-legend" aria-hidden="true">
        <span className="tl-legend-item">
          <span className="tl-swatch" />
          {t("timeline.legend.system")}
        </span>
        {next ? (
          <span className="tl-legend-item">
            <span className="tl-swatch tl-swatch--next" />
            {t("timeline.legend.nursery")}
          </span>
        ) : null}
      </div>

      <div className="tl-chart" aria-hidden="true">
        <div className="tl-lanes">
          <div className="tl-lane">
            <span className="tl-lane-label">{t("timeline.lanes.system")}</span>
            <div className="tl-track">
              {systemBar ? (
                <span
                  className="tl-bar"
                  style={{ left: `${systemBar.left}%`, width: `${systemBar.width}%` }}
                >
                  <span className="tl-bar-label">{cropName(current.crop, locale)}</span>
                </span>
              ) : null}
            </div>
          </div>
          {next ? (
            <div className="tl-lane">
              <span className="tl-lane-label">{t("timeline.lanes.nursery")}</span>
              <div className="tl-track">
                {nurseryBar ? (
                  <span
                    className="tl-bar tl-bar--next"
                    style={{ left: `${nurseryBar.left}%`, width: `${nurseryBar.width}%` }}
                  >
                    <span className="tl-bar-label">{cropName(next.crop, locale)}</span>
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="tl-overlay">
            {transplantPercent !== null ? (
              <span className="tl-connector" style={{ left: `${transplantPercent}%` }} />
            ) : null}
            {todayPercent !== null ? (
              <span className="tl-today" style={{ left: `${todayPercent}%` }} />
            ) : null}
          </div>
        </div>
        <div className="tl-axis">
          <span className="tl-axis-tick">{formatDateShort(window.start, locale)}</span>
          {todayPercent !== null ? (
            <span className="tl-axis-tick">{t("timeline.today")}</span>
          ) : null}
          <span className="tl-axis-tick tl-axis-tick--end">
            {formatDateShort(window.end, locale)}
          </span>
        </div>
      </div>

      <p className="tl-summary">
        <span className="tl-summary-line">{summary}</span>
      </p>

      {variant === "preview" && onViewFull ? (
        <div className="tl-foot">
          <button type="button" className="text-link" onClick={onViewFull}>
            {t("timeline.viewFull")}
            <IconChevronRight size={16} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
