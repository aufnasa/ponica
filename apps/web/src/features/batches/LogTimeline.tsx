import { useMemo, useState, type MouseEvent } from "react";
import type { LogType, LogView } from "@ponica/shared";
import { startOfMytDay } from "@ponica/shared";
import { useTranslation } from "react-i18next";
import type { PhotoViewerOriginRect } from "@/components/ui/PhotoViewer";
import { Button, Card, EmptyState, IconButton, PhotoViewer, Section, Sheet } from "./ui";
import { HealthBadge } from "./HealthBadge";
import { formatDateTime, formatRelativeDay, formatWeekdayDate } from "./shell";
import { useLocale } from "./labels";
import { BasketIcon, CameraIcon, DropIcon, NoteIcon, SproutIcon, TrashIcon } from "./icons";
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
  /** Deletes one log; resolves once the API (and cache invalidation) is done. */
  onDelete(logId: string): Promise<void>;
}

/**
 * Chronological batch ledger, newest first (the `.list--divided` + `.row` contract).
 * Long lists (> 8 entries) are grouped by MYT day; AI entries carry the stored health badge
 * and a photo thumbnail link.
 */
export function LogTimeline({ logs, now, onScan, onDelete }: LogTimelineProps) {
  const { t } = useTranslation("batch");
  const locale = useLocale();
  const [photo, setPhoto] = useState<{
    src: string;
    label: string;
    origin: PhotoViewerOriginRect | null;
  } | null>(null);
  const openPhoto = (src: string, label: string, origin: PhotoViewerOriginRect | null) =>
    setPhoto({ src, label, origin });

  // Destructive confirm: one sheet in the timeline, opened from any row's quiet trash
  // action. Deletion is log-only (the sheet copy says so) and keeps the dialog open on
  // failure so the inline error/toast and the retry path stay in context.
  const [deleteTarget, setDeleteTarget] = useState<LogView | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function confirmDelete(): Promise<void> {
    if (deleteTarget === null || deleting) return;
    setDeleting(true);
    try {
      await onDelete(deleteTarget.id);
      setDeleteTarget(null);
    } catch {
      /* the hook shows the error toast; keep the sheet open for a retry */
    } finally {
      setDeleting(false);
    }
  }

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
          <Card>
            <EmptyState
              title={t("log.emptyTitle")}
              description={t("log.emptyBody")}
              action={
                <Button variant="primary" icon={<CameraIcon />} onClick={onScan}>
                  {t("log.emptyAction")}
                </Button>
              }
            />
          </Card>
        ) : groups === null ? (
          <Card>
            <LogList logs={sorted} onOpenPhoto={openPhoto} onRequestDelete={setDeleteTarget} />
          </Card>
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
                <Card>
                  <LogList
                    logs={group.entries}
                    onOpenPhoto={openPhoto}
                    onRequestDelete={setDeleteTarget}
                  />
                </Card>
              </section>
            ))}
          </div>
        )}
      </Section>
      <PhotoViewer
        open={photo !== null}
        src={photo?.src ?? null}
        label={photo?.label ?? t("log.photoAlt")}
        originRect={photo?.origin ?? null}
        onClose={() => setPhoto(null)}
      />

      <Sheet
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        title={t("log.deleteTitle")}
        description={t("log.deleteBody")}
        data-testid="log-delete-sheet"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
              data-testid="log-delete-cancel"
            >
              {t("log.deleteCancel")}
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={() => void confirmDelete()}
              data-testid="log-delete-confirm"
            >
              {t("log.deleteConfirm")}
            </Button>
          </>
        }
      >
        {deleteTarget !== null ? (
          <div className="wb-log-delete-summary">
            <span className="icon-tile icon-tile--sm" aria-hidden="true">
              <LogIcon type={deleteTarget.logType} />
            </span>
            <span className="wb-log-delete-text">
              <span className="wb-log-delete-title">
                {t(LOG_TITLE_KEYS[deleteTarget.logType])}
              </span>
              {deleteTarget.note ? (
                <span className="wb-log-delete-note">{deleteTarget.note}</span>
              ) : null}
              <time
                className="wb-log-time"
                dateTime={new Date(deleteTarget.createdAt).toISOString()}
              >
                {formatDateTime(deleteTarget.createdAt, locale)}
              </time>
            </span>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}

type OpenPhoto = (src: string, label: string, origin: PhotoViewerOriginRect | null) => void;
type RequestDelete = (log: LogView) => void;

function LogList({
  logs,
  onOpenPhoto,
  onRequestDelete,
}: {
  logs: LogView[];
  onOpenPhoto: OpenPhoto;
  onRequestDelete: RequestDelete;
}) {
  return (
    <ol className="list list--divided wb-log-list">
      {logs.map((log) => (
        <LogEntry key={log.id} log={log} onOpenPhoto={onOpenPhoto} onRequestDelete={onRequestDelete} />
      ))}
    </ol>
  );
}

function LogEntry({
  log,
  onOpenPhoto,
  onRequestDelete,
}: {
  log: LogView;
  onOpenPhoto: OpenPhoto;
  onRequestDelete: RequestDelete;
}) {
  const { t } = useTranslation("batch");
  const locale = useLocale();
  const isAi = log.logType === "ai_scan";

  return (
    <li className="row wb-log-row">
      <span className={isAi ? "icon-tile icon-tile--sm tone-cyan" : "icon-tile icon-tile--sm"} aria-hidden="true">
        <LogIcon type={log.logType} />
      </span>
      <span className="row-text">
        <span className="wb-log-title-line">
          <span className="row-title wb-log-title">{t(LOG_TITLE_KEYS[log.logType])}</span>
          {log.aiHealthStatus ? <HealthBadge status={log.aiHealthStatus} /> : null}
        </span>
        {log.note ? <span className="row-sub wb-log-note">{log.note}</span> : null}
        <time className="wb-log-time" dateTime={new Date(log.createdAt).toISOString()}>
          {formatDateTime(log.createdAt, locale)}
        </time>
      </span>
      <span className="row-figure wb-log-figure">
        {log.photoUrl ? (
          <button
            type="button"
            className="wb-log-photo"
            onClick={(event: MouseEvent<HTMLButtonElement>) => {
              if (!log.photoUrl) return;
              const rect = event.currentTarget.getBoundingClientRect();
              onOpenPhoto(log.photoUrl, t("log.photoAlt"), {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              });
            }}
            aria-label={t("log.viewPhoto")}
          >
            <img
              className="wb-log-thumb"
              src={log.photoUrl}
              alt={t("log.photoAlt")}
              loading="lazy"
              decoding="async"
            />
          </button>
        ) : null}
        <IconButton
          label={t("log.delete")}
          icon={<TrashIcon size={18} />}
          className="wb-log-delete"
          onClick={() => onRequestDelete(log)}
          data-testid="log-delete"
        />
      </span>
    </li>
  );
}
