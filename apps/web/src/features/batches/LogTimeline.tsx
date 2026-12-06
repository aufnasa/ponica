import { useMemo, useState } from "react";
import type { LogType, LogView } from "@ponica/shared";
import { startOfMytDay } from "@ponica/shared";
import { useTranslation } from "react-i18next";
import { Button, EmptyState, PhotoViewer, Section } from "./ui";
import { HealthBadge } from "./HealthBadge";
import { formatDateTime, formatRelativeDay, formatWeekdayDate } from "./shell";
import { useLocale } from "./labels";
import { BasketIcon, CameraIcon, DropIcon, NoteIcon, SproutIcon } from "./icons";
import "./batches-shared.css";

const LOG_TITLE_KEYS: Record<LogType, string> = {
  stage_change: "log.type.stageChange",
  ab_topup: "log.type.abTopup",
  ai_scan: "log.type.aiScan",
  note: "log.type.note",
  harvest: "log.type.harvest",
};

function LogIcon({ type }: { type: LogType }) {
  switch (type) {
    case "stage_change":
      return <SproutIcon />;
    case "ab_topup":
      return <DropIcon />;
    case "ai_scan":
      return <CameraIcon />;
    case "note":
      return <NoteIcon />;
    case "harvest":
      return <BasketIcon />;
  }
}

interface LogTimelineProps {
  logs: LogView[];
  now: number;
  onScan(): void;
}

/**
 * Chronological batch log, newest first. Long lists (> 8 entries) are grouped by MYT day.
 * AI entries carry the stored health badge and a photo thumbnail link.
 */
export function LogTimeline({ logs, now, onScan }: LogTimelineProps) {
  const { t } = useTranslation("batch");
  const locale = useLocale();
  const [photo, setPhoto] = useState<{ src: string; label: string } | null>(null);
  const openPhoto = (src: string, label: string) => setPhoto({ src, label });

  const sorted = useMemo(() => [...logs].sort((a, b) => b.createdAt - a.createdAt), [logs]);
  const groups = useMemo(() => {
    if (sorted.length <= 8) return null;
    const byDay = new Map<number, LogView[]>();
    for (const log of sorted) {
      const day = startOfMytDay(log.createdAt);
      const bucket = byDay.get(day);
      if (bucket) bucket.push(log);
      else byDay.set(day, [log]);
    }
    return [...byDay.entries()].map(([day, entries]) => ({ day, entries }));
  }, [sorted]);

  return (
    <div className="wb-log" data-testid="log-timeline">
      <Section title={t("log.title")} meta={sorted.length > 0 ? t("log.count", { n: sorted.length }) : undefined}>
        {sorted.length === 0 ? (
          <EmptyState
            title={t("log.emptyTitle")}
            description={t("log.emptyBody")}
            action={
              <Button variant="primary" icon={<CameraIcon />} onClick={onScan}>
                {t("log.emptyAction")}
              </Button>
            }
          />
        ) : groups === null ? (
          <LogList logs={sorted} onOpenPhoto={openPhoto} />
        ) : (
          <div className="wb-log-groups">
            {groups.map((group) => (
              <section
                key={group.day}
                className="wb-log-group"
                aria-label={formatWeekdayDate(group.day, locale)}
              >
                <h3 className="wb-log-day">
                  <span>{formatWeekdayDate(group.day, locale)}</span>
                  <span className="wb-log-day-rel">{formatRelativeDay(group.day, locale, now)}</span>
                </h3>
                <LogList logs={group.entries} onOpenPhoto={openPhoto} />
              </section>
            ))}
          </div>
        )}
      </Section>
      <PhotoViewer
        open={photo !== null}
        src={photo?.src ?? null}
        label={photo?.label ?? t("log.photoAlt")}
        onClose={() => setPhoto(null)}
      />
    </div>
  );
}

type OpenPhoto = (src: string, label: string) => void;

function LogList({ logs, onOpenPhoto }: { logs: LogView[]; onOpenPhoto: OpenPhoto }) {
  return (
    <ol className="log-timeline">
      {logs.map((log) => (
        <LogEntry key={log.id} log={log} onOpenPhoto={onOpenPhoto} />
      ))}
    </ol>
  );
}

function LogEntry({ log, onOpenPhoto }: { log: LogView; onOpenPhoto: OpenPhoto }) {
  const { t } = useTranslation("batch");
  const locale = useLocale();

  return (
    <li className="log-entry">
      <span className="log-entry-icon" aria-hidden="true">
        <LogIcon type={log.logType} />
      </span>
      <div className="log-entry-body">
        <span className="log-entry-title">{t(LOG_TITLE_KEYS[log.logType])}</span>
        {log.note ? <span className="log-entry-note">{log.note}</span> : null}
        <time className="log-entry-meta" dateTime={new Date(log.createdAt).toISOString()}>
          {formatDateTime(log.createdAt, locale)}
        </time>
        {log.aiHealthStatus ? (
          <span className="wb-log-ai">
            <HealthBadge status={log.aiHealthStatus} />
          </span>
        ) : null}
      </div>
      {log.photoUrl ? (
        <button
          type="button"
          className="wb-log-photo"
          onClick={() => {
            if (log.photoUrl) onOpenPhoto(log.photoUrl, t("log.photoAlt"));
          }}
          aria-label={t("log.viewPhoto")}
        >
          <img className="log-entry-thumb" src={log.photoUrl} alt={t("log.photoAlt")} loading="lazy" decoding="async" />
        </button>
      ) : null}
    </li>
  );
}
