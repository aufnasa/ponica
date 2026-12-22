import { useState, type CSSProperties } from "react";
import { useLocale, useTranslation } from "@/lib/i18n";
import { formatDate, formatRelativeDay, formatWeekdayDate, useNow } from "@/lib/format";
import { useAbTopUp, useAdvanceStage, useDashboard, useStartNursery } from "@/lib/hooks";
import { navigateTo } from "@/router";
import {
  AppLink,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHead,
  Sheet,
  Skeleton,
  SkeletonRows,
  StatusBadge,
  TextLink,
} from "@/components/ui";
import {
  IconCalendar,
  IconCheckCircle,
  IconChevronRight,
  IconClock,
  IconInfo,
  IconList,
  IconPlant,
} from "@/components/ui/icons";
import { BatchRow, CropIcon, OverlapTimeline, PushPrompt } from "@/components/product";
import { computeBatchDates, cropName, cropRef, mytDaysBetween, MYT_OFFSET_MS } from "@ponica/shared";
import type { CropRef, Locale, LogType, TaskItem } from "@ponica/shared";
import "./HariIniPage.css";

const MAX_TASKS = 3;
const MAX_BATCHES = 4;
const MAX_ACTIVITY = 3;

function greetingBucket(now: number): "morning" | "midday" | "evening" | "night" {
  const hour = new Date(now + MYT_OFFSET_MS).getUTCHours();
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 15) return "midday";
  if (hour >= 15 && hour < 19) return "evening";
  return "night";
}

export default function HariIniPage() {
  const { t } = useTranslation("dashboard");
  const { t: tc } = useTranslation();
  const locale: Locale = useLocale();
  const now = useNow(60_000);
  const dashboard = useDashboard();
  const startNursery = useStartNursery();
  const abTopUp = useAbTopUp();
  const advanceStage = useAdvanceStage();
  const [harvestTask, setHarvestTask] = useState<TaskItem | null>(null);

  const bucket = greetingBucket(now);

  function greetingLabel(): string {
    switch (bucket) {
      case "morning":
        return t("greeting.morning");
      case "midday":
        return t("greeting.midday");
      case "evening":
        return t("greeting.evening");
      case "night":
        return t("greeting.night");
    }
  }

  /** Today/yesterday stay relative; older activity shows the real date (never "overdue"). */
  function activityTime(ts: number): string {
    return mytDaysBetween(now, ts) >= -1 ? formatRelativeDay(ts, locale, now) : formatDate(ts, locale);
  }

  function logTypeLabel(logType: LogType): string {
    switch (logType) {
      case "stage_change":
        return t("activity.types.stage_change");
      case "ab_topup":
        return t("activity.types.ab_topup");
      case "ai_scan":
        return t("activity.types.ai_scan");
      case "note":
        return t("activity.types.note");
      case "harvest":
        return t("activity.types.harvest");
    }
  }

  function taskTitle(task: TaskItem): string {
    switch (task.kind) {
      case "germinate":
        return t("tasks.germinate", { crop: cropName(task.crop, locale) });
      case "ab_topup":
        return t("tasks.abTopup", { system: task.systemName });
      case "harvest":
        return t("tasks.harvest", { crop: cropName(task.crop, locale) });
    }
  }

  function taskMeta(task: TaskItem): string {
    const relative = formatRelativeDay(task.dueAt, locale, now);
    switch (task.kind) {
      case "germinate":
        return t("tasks.metaGerminate", { system: task.systemName, relative });
      case "ab_topup":
        return t("tasks.metaAbTopup", { crop: cropName(task.crop, locale), relative });
      case "harvest":
        return t("tasks.metaHarvest", { system: task.systemName, relative });
    }
  }

  function taskActionLabel(task: TaskItem): string {
    switch (task.kind) {
      case "germinate":
        return t("tasks.action.germinate");
      case "ab_topup":
        return t("tasks.action.abTopup");
      case "harvest":
        return t("tasks.action.harvest");
    }
  }

  function isTaskPending(task: TaskItem): boolean {
    if (task.kind === "germinate") {
      return startNursery.isPending && startNursery.variables?.batchId === task.batchId;
    }
    if (task.kind === "ab_topup") {
      return abTopUp.isPending && abTopUp.variables?.batchId === task.batchId;
    }
    return advanceStage.isPending && advanceStage.variables?.batchId === task.batchId;
  }

  function runTask(task: TaskItem) {
    if (task.kind === "germinate") {
      startNursery.mutate({ batchId: task.batchId });
      return;
    }
    if (task.kind === "ab_topup") {
      abTopUp.mutate({ batchId: task.batchId });
      return;
    }
    setHarvestTask(task);
  }

  function confirmHarvest() {
    if (!harvestTask) return;
    advanceStage.mutate(
      { batchId: harvestTask.batchId, stage: "harvested" },
      { onSuccess: () => setHarvestTask(null) },
    );
  }

  const head = (
    <PageHead
      title={greetingLabel()}
      sub={formatWeekdayDate(now, locale)}
    />
  );

  if (dashboard.isLoading) {
    return (
      <div className="page page-hari-ini" data-testid="page-hari-ini">
        {head}
        <div className="dash-grid hari-ini-skeleton" aria-busy="true">
          <div className="dash-col dash-col--main">
            <div className="card">
              <div className="card-body">
                <Skeleton lines={2} height="1.5rem" />
              </div>
            </div>
            <div className="card">
              <SkeletonRows rows={3} tile={false} />
            </div>
          </div>
          <div className="dash-col dash-col--side">
            <div className="card">
              <SkeletonRows rows={2} />
            </div>
            <div className="card">
              <div className="card-body">
                <Skeleton lines={3} />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (dashboard.isError || !dashboard.data) {
    return (
      <div className="page page-hari-ini" data-testid="page-hari-ini">
        {head}
        <ErrorState
          error={dashboard.error}
          title={t("error.title")}
          onRetry={() => {
            void dashboard.refetch();
          }}
        />
      </div>
    );
  }

  const data = dashboard.data;

  if (data.systemCount === 0) {
    return (
      <div className="page page-hari-ini" data-testid="page-hari-ini">
        {head}
        <EmptyState
          title={t("firstRun.title")}
          description={t("firstRun.body")}
          action={
            <Button variant="primary" onClick={() => navigateTo("/sistem")}>
              {t("firstRun.cta")}
            </Button>
          }
        />
      </div>
    );
  }

  const guideSystemId = data.systems[0]?.id ?? null;

  const tasks: TaskItem[] = data.tasks.slice(0, MAX_TASKS);
  const activeBatches = data.batches.filter((batch) => batch.status === "active").slice(0, MAX_BATCHES);
  const recentLogs = data.recentLogs.slice(0, MAX_ACTIVITY);
  const zeroGapItem = data.zeroGap[0] ?? null;
  const zeroGapBatch =
    zeroGapItem && data ? data.batches.find((batch) => batch.id === zeroGapItem.batchId) ?? null : null;
  const harvestBatch =
    harvestTask && data ? data.batches.find((batch) => batch.id === harvestTask.batchId) ?? null : null;

  const overdueCount = data.tasks.filter((task) => task.state === "overdue").length;
  const dueCount = data.tasks.filter((task) => task.state === "due").length;
  const actionCount = overdueCount + dueCount;
  const slotRatio =
    data.stats.totalSlots > 0
      ? Math.min(1, Math.max(0, data.stats.usedSlots / data.stats.totalSlots))
      : 0;
  const slotPercent = `${Math.round(slotRatio * 100)}%`;

  let timelineNext: { crop: CropRef; germinateAt: number; harvestAt: number } | null = null;
  if (zeroGapItem && zeroGapBatch && zeroGapBatch.nextCrop && zeroGapItem.nextGerminateAt !== null) {
    const nextDates = computeBatchDates({ startedAt: zeroGapItem.nextGerminateAt, crop: zeroGapBatch.nextCrop });
    timelineNext = {
      crop: cropRef(zeroGapBatch.nextCrop),
      germinateAt: zeroGapItem.nextGerminateAt,
      harvestAt: nextDates.expectedHarvestAt,
    };
  }

  return (
    <div className="page page-hari-ini" data-testid="page-hari-ini">
      {head}

      <div className="dash-grid">
        <div className="dash-col dash-col--main">
          {/* 1. Today — native grouped summary + action rows in one card. */}
          <section className="section dash-tasks" aria-labelledby="dash-tasks-title">
            <div className="section-head">
              <h2 className="section-title" id="dash-tasks-title">
                {t("sections.tasks")}
              </h2>
              <span className="section-meta num">{actionCount}</span>
              <TextLink to="/sistem" className="section-action">
                {t("tasks.viewSystems")}
                <IconChevronRight aria-hidden="true" size={14} />
              </TextLink>
            </div>

            <div className="card dash-today" data-testid="task-list">
              <div className="today-head">
                <div className="today-head-row">
                  <span className="today-date">
                    <IconCalendar aria-hidden="true" />
                    {formatDate(now, locale)}
                  </span>
                  <span className="today-chips">
                    {overdueCount > 0 ? (
                      <Badge tone="danger" dot>
                        {tc("status.overdue")} {overdueCount}
                      </Badge>
                    ) : null}
                    {dueCount > 0 ? (
                      <Badge tone="warn" dot>
                        {tc("status.due")} {dueCount}
                      </Badge>
                    ) : null}
                    {actionCount === 0 ? (
                      <Badge tone="ok" dot>
                        {tc("status.ok")}
                      </Badge>
                    ) : null}
                  </span>
                </div>
                <p className="today-count">
                  <span className="today-count-value num">{actionCount}</span>
                  <span className="today-count-label">{tc("status.needsAction")}</span>
                </p>
              </div>

              <div className="today-facts">
                <div className="today-slot">
                  <div className="today-slot-head">
                    <span className="today-slot-label">{tc("slot.used")}</span>
                    <span className="today-slot-value num">{slotPercent}</span>
                  </div>
                  <span
                    className="progress progress--sm"
                    role="progressbar"
                    aria-label={tc("slot.used")}
                    aria-valuemin={0}
                    aria-valuemax={Math.max(data.stats.totalSlots, 1)}
                    aria-valuenow={Math.min(data.stats.usedSlots, Math.max(data.stats.totalSlots, 1))}
                    aria-valuetext={tc("units.slots", {
                      used: data.stats.usedSlots,
                      total: data.stats.totalSlots,
                    })}
                  >
                    <span
                      className="progress-fill"
                      style={{ "--value": slotPercent } as CSSProperties}
                    />
                  </span>
                </div>

                <dl className="today-stats">
                  <div className="today-stat">
                    <dt>{t("sections.batches")}</dt>
                    <dd className="num">{data.stats.activeBatches}</dd>
                  </div>
                  <div className="today-stat">
                    <dt>{tc("stages.readyToHarvest")}</dt>
                    <dd className="num">{data.stats.readyToHarvest}</dd>
                  </div>
                  <div className="today-stat">
                    <dt>{tc("timeline.lanes.nursery")}</dt>
                    <dd className="num">{data.zeroGap.length}</dd>
                  </div>
                </dl>
              </div>

              {tasks.length === 0 ? (
                <div className="empty-inline">
                  <IconCheckCircle aria-hidden="true" />
                  <div className="empty-inline-text">
                    <p className="empty-inline-title">{t("tasks.quiet.title")}</p>
                    <p className="empty-inline-body">{t("tasks.quiet.body")}</p>
                  </div>
                </div>
              ) : (
                <div className="list list--divided today-tasks">
                  {tasks.map((task) => (
                    <article
                      className={`task-card${task.state === "overdue" ? " is-overdue" : ""}`}
                      data-testid="task-card"
                      key={task.id}
                    >
                      <CropIcon crop={task.crop} />
                      <div className="row-text task-card-text">
                        <span className="row-title">{taskTitle(task)}</span>
                        <span className="row-sub task-card-meta">
                          <StatusBadge state={task.state} />
                          <span>{taskMeta(task)}</span>
                          <span className="task-card-date num">
                            {t("tasks.dueOn", { date: formatDate(task.dueAt, locale) })}
                          </span>
                        </span>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        className="task-action"
                        data-testid="task-action"
                        loading={isTaskPending(task)}
                        onClick={() => runTask(task)}
                      >
                        {taskActionLabel(task)}
                      </Button>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="dash-col dash-col--side">
          {/* 4. Active batches. */}
          <section className="section dash-batches" aria-labelledby="dash-batches-title">
            <div className="section-head">
              <h2 className="section-title" id="dash-batches-title">
                {t("sections.batches")}
              </h2>
              <span className="section-meta num">{activeBatches.length}</span>
              <TextLink to="/tanam" className="section-action">
                {t("batches.viewAll")}
                <IconChevronRight aria-hidden="true" size={14} />
              </TextLink>
            </div>

            <div
              className={activeBatches.length > 0 ? "card list--divided batch-list" : "card batch-list"}
              data-testid="batch-list"
            >
              {activeBatches.length === 0 ? (
                <div className="empty">
                  <span className="empty-icon" aria-hidden="true">
                    <IconPlant />
                  </span>
                  <p className="empty-title">{t("batches.empty.title")}</p>
                  <p className="empty-text">{t("batches.empty.body")}</p>
                  <div className="empty-action">
                    <Button variant="secondary" onClick={() => navigateTo("/tanam/baharu")}>
                      {t("batches.empty.cta")}
                    </Button>
                  </div>
                </div>
              ) : (
                activeBatches.map((batch) => <BatchRow key={batch.id} batch={batch} showSystem />)
              )}
            </div>
          </section>

          {/* 5. Zero-gap instrument — the signature succession timeline. */}
          <section className="section dash-zero-gap" aria-labelledby="dash-zero-gap-title">
            <div className="section-head">
              <h2 className="section-title" id="dash-zero-gap-title">
                {t("zeroGap.eyebrow")}
              </h2>
              <span className="section-meta num">{data.zeroGap.length}</span>
            </div>

            <div className="card zero-gap" data-testid="zero-gap-card">
              {zeroGapItem && zeroGapBatch ? (
                <div className="card-body zero-gap-body">
                  <div className="zero-gap-head">
                    <p className="zero-gap-figure">
                      {zeroGapItem.daysRemaining === 0 ? (
                        <span className="zero-gap-figure-word">{t("zeroGap.dueToday")}</span>
                      ) : (
                        <span className="zero-gap-number num">{Math.abs(zeroGapItem.daysRemaining)}</span>
                      )}
                      {zeroGapItem.daysRemaining !== 0 ? (
                        <span className="zero-gap-unit">
                          {zeroGapItem.daysRemaining < 0 ? t("zeroGap.numberUnitLate") : t("zeroGap.numberUnit")}
                        </span>
                      ) : null}
                    </p>
                    {zeroGapItem.dueNow ? (
                      <span className="badge is-warn badge--dot">{tc("status.due")}</span>
                    ) : null}
                  </div>

                  <h3 className="zero-gap-title">
                    {zeroGapItem.daysRemaining < 0
                      ? t("zeroGap.nextSowPast", {
                          crop: cropName(zeroGapItem.nextCrop ?? zeroGapItem.crop, locale),
                          date: formatDate(zeroGapItem.nextGerminateAt, locale),
                        })
                      : zeroGapItem.daysRemaining === 0
                        ? t("zeroGap.nextSowToday", {
                            crop: cropName(zeroGapItem.nextCrop ?? zeroGapItem.crop, locale),
                          })
                        : t("zeroGap.nextSow", {
                            crop: cropName(zeroGapItem.nextCrop ?? zeroGapItem.crop, locale),
                            date: formatDate(zeroGapItem.nextGerminateAt, locale),
                          })}
                  </h3>
                  <p className="zero-gap-meta">
                    {t("zeroGap.harvestMeta", {
                      crop: cropName(zeroGapBatch.crop, locale),
                      date: formatDate(zeroGapItem.harvestAt, locale),
                      system: zeroGapItem.systemName,
                    })}
                  </p>

                  <OverlapTimeline
                    current={{
                      crop: cropRef(zeroGapBatch.crop),
                      startAt: zeroGapBatch.startedAt,
                      harvestAt: zeroGapBatch.expectedHarvestAt,
                    }}
                    next={timelineNext}
                    now={now}
                    variant="preview"
                    onViewFull={() => navigateTo(`/batch/${zeroGapBatch.id}`)}
                  />

                  {zeroGapItem.dueNow ? (
                    <Button
                      variant="primary"
                      block
                      data-testid="zero-gap-start"
                      loading={startNursery.isPending && startNursery.variables?.batchId === zeroGapItem.batchId}
                      onClick={() => startNursery.mutate({ batchId: zeroGapItem.batchId })}
                    >
                      {t("zeroGap.start")}
                    </Button>
                  ) : null}
                  {data.zeroGap.length > 1 ? (
                    <p className="zero-gap-others">
                      {t("zeroGap.others", { count: data.zeroGap.length - 1 })}
                    </p>
                  ) : null}
                </div>
              ) : (
                <div className="card-body zero-gap-body">
                  <h3 className="zero-gap-title">{t("zeroGap.empty.title")}</h3>
                  <p className="zero-gap-meta">{t("zeroGap.empty.body")}</p>
                  <Button variant="primary" block onClick={() => navigateTo("/tanam/baharu")}>
                    {t("zeroGap.empty.cta")}
                  </Button>
                </div>
              )}
            </div>
          </section>

          {/* 6. Recent activity. */}
          <section className="section dash-activity" aria-labelledby="dash-activity-title">
            <div className="section-head">
              <h2 className="section-title" id="dash-activity-title">
                {t("sections.activity")}
              </h2>
              <span className="section-meta num">{recentLogs.length}</span>
            </div>

            <div
              className={recentLogs.length > 0 ? "card list--divided activity-list" : "card activity-list"}
              data-testid="activity-list"
            >
              {recentLogs.length === 0 ? (
                <div className="empty">
                  <span className="empty-icon" aria-hidden="true">
                    <IconClock />
                  </span>
                  <p className="empty-title">{t("activity.empty.title")}</p>
                  <p className="empty-text">{t("activity.empty.body")}</p>
                </div>
              ) : (
                recentLogs.map((log) => (
                  <AppLink key={log.id} to={`/batch/${log.batchId}`} className="row activity-row">
                    <CropIcon crop={log.crop} />
                    <span className="row-text">
                      <span className="row-title">{logTypeLabel(log.logType)}</span>
                      <span className="row-sub">
                        {t("activity.entry", {
                          crop: cropName(log.crop, locale),
                          system: log.systemName,
                        })}
                        {log.aiHealthStatus ? (
                          <Badge
                            tone={
                              log.aiHealthStatus === "healthy"
                                ? "ok"
                                : log.aiHealthStatus === "needs_attention"
                                  ? "warn"
                                  : "danger"
                            }
                          >
                            {log.aiHealthStatus === "healthy"
                              ? t("activity.health.healthy")
                              : log.aiHealthStatus === "needs_attention"
                                ? t("activity.health.needs_attention")
                                : t("activity.health.critical")}
                          </Badge>
                        ) : null}
                      </span>
                    </span>
                    <span className="row-figure">
                      <span className="row-note">{activityTime(log.createdAt)}</span>
                    </span>
                    <IconChevronRight className="row-chevron" aria-hidden="true" />
                  </AppLink>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      {data.stats.activeBatches > 0 ? <PushPrompt variant="card" /> : null}

      {guideSystemId ? (
        <AppLink
          to={`/sistem/${guideSystemId}`}
          className="card dash-guide"
          data-testid="dash-guide"
        >
          <span className="dash-guide-head">
            <span className="icon-tile tone-cyan" aria-hidden="true">
              <IconList />
            </span>
            <span className="dash-guide-title">{t("guide.title")}</span>
            <IconChevronRight className="dash-guide-chevron" aria-hidden="true" />
          </span>
          <span className="dash-guide-body">{t("guide.body")}</span>
          <span className="dash-guide-action">{t("guide.link")}</span>
        </AppLink>
      ) : null}

      <Sheet
        open={harvestTask !== null}
        onClose={() => setHarvestTask(null)}
        title={harvestTask ? t("tasks.harvestSheet.title", { crop: cropName(harvestTask.crop, locale) }) : ""}
        footer={
          <>
            <Button variant="secondary" onClick={() => setHarvestTask(null)}>
              {t("tasks.harvestSheet.cancel")}
            </Button>
            <Button variant="primary" loading={advanceStage.isPending} onClick={confirmHarvest}>
              {t("tasks.harvestSheet.confirm")}
            </Button>
          </>
        }
      >
        {harvestTask ? (
          <div className="hari-ini-harvest-confirm" data-testid="task-harvest-confirm">
            <p className="hari-ini-harvest-body">
              {t("tasks.harvestSheet.body", {
                count: harvestTask.slotsUsed,
                system: harvestTask.systemName,
              })}
            </p>
            {harvestBatch?.nextGerminateAt ? (
              <div className="note note--jade">
                <IconInfo className="note-icon" aria-hidden="true" />
                <div className="note-body">
                  <p className="note-text">
                    {t("tasks.harvestSheet.nextSow", { date: formatDate(harvestBatch.nextGerminateAt, locale) })}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
