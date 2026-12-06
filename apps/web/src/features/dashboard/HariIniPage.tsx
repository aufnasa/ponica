import { useState } from "react";
import { useLocale, useTranslation } from "@/lib/i18n";
import { formatDate, formatRelativeDay, formatWeekdayDate, useNow } from "@/lib/format";
import { useAbTopUp, useAdvanceStage, useDashboard, useStartNursery } from "@/lib/hooks";
import { navigateTo } from "@/router";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Note,
  PageHead,
  Row,
  Section,
  Sheet,
  Skeleton,
  StatusBadge,
  TaskKindBadge,
  TextLink,
} from "@/components/ui";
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

  const data = dashboard.data;
  const tasks: TaskItem[] = data ? data.tasks.slice(0, MAX_TASKS) : [];
  const activeBatches = data ? data.batches.filter((batch) => batch.status === "active").slice(0, MAX_BATCHES) : [];
  const recentLogs = data ? data.recentLogs.slice(0, MAX_ACTIVITY) : [];
  const zeroGapItem = data?.zeroGap[0] ?? null;
  const zeroGapBatch = zeroGapItem && data ? data.batches.find((batch) => batch.id === zeroGapItem.batchId) ?? null : null;
  const harvestBatch = harvestTask && data
    ? data.batches.find((batch) => batch.id === harvestTask.batchId) ?? null
    : null;

  let timelineNext: { crop: CropRef; germinateAt: number; harvestAt: number } | null = null;
  if (zeroGapItem && zeroGapBatch && zeroGapBatch.nextCrop && zeroGapItem.nextGerminateAt !== null) {
    const nextDates = computeBatchDates({ startedAt: zeroGapItem.nextGerminateAt, crop: zeroGapBatch.nextCrop });
    timelineNext = {
      crop: cropRef(zeroGapBatch.nextCrop),
      germinateAt: zeroGapItem.nextGerminateAt,
      harvestAt: nextDates.expectedHarvestAt,
    };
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
        <div className="hari-ini-grid hari-ini-skeleton" aria-busy="true">
          <div className="hari-ini-column">
            <Skeleton lines={3} />
            <Skeleton height="9rem" />
          </div>
          <div className="hari-ini-column">
            <Skeleton lines={2} />
            <Skeleton lines={3} />
          </div>
        </div>
      </div>
    );
  }

  if (dashboard.isError || !data) {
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

  return (
    <div className="page page-hari-ini" data-testid="page-hari-ini">
      {head}

      <div className="hari-ini-grid">
        <div className="hari-ini-column hari-ini-column--main">
          <Section
            title={t("sections.tasks")}
            action={<TextLink to="/sistem" className="section-action">{t("tasks.viewSystems")}</TextLink>}
          >
            <div className="task-list" data-testid="task-list">
              {tasks.length === 0 ? (
                <Note tone="leaf" title={t("tasks.quiet.title")}>
                  {t("tasks.quiet.body")}
                </Note>
              ) : (
                tasks.map((task) => (
                  <article
                    className={`task-card${task.state === "overdue" ? " is-danger" : ""}`}
                    data-testid="task-card"
                    key={task.id}
                  >
                    <div className="task-card-head">
                      <TaskKindBadge kind={task.kind} />
                      <StatusBadge state={task.state} />
                    </div>
                    <h3 className="task-card-title">{taskTitle(task)}</h3>
                    <p className="task-card-meta">{taskMeta(task)}</p>
                    <p className="task-card-date">
                      {t("tasks.dueOn", { date: formatDate(task.dueAt, locale) })}
                    </p>
                    <Button
                      variant="primary"
                      block
                      data-testid="task-action"
                      loading={isTaskPending(task)}
                      onClick={() => runTask(task)}
                    >
                      {taskActionLabel(task)}
                    </Button>
                  </article>
                ))
              )}
            </div>
          </Section>

          <section className="card card--ink zero-gap" data-testid="zero-gap-card">
            <p className="zero-gap-eyebrow">{t("zeroGap.eyebrow")}</p>
            {zeroGapItem && zeroGapBatch ? (
              <>
                <div className="zero-gap-figure">
                  {zeroGapItem.daysRemaining === 0 ? (
                    <span className="zero-gap-figure-word">{t("zeroGap.dueToday")}</span>
                  ) : (
                    <span className="zero-gap-number">{Math.abs(zeroGapItem.daysRemaining)}</span>
                  )}
                  {zeroGapItem.daysRemaining !== 0 ? (
                    <span className="zero-gap-unit">
                      {zeroGapItem.daysRemaining < 0 ? t("zeroGap.numberUnitLate") : t("zeroGap.numberUnit")}
                    </span>
                  ) : null}
                </div>
                <h2 className="zero-gap-title">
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
                </h2>
                <p className="card-meta zero-gap-meta">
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
                  <p className="card-meta zero-gap-others">
                    {t("zeroGap.others", { count: data.zeroGap.length - 1 })}
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <h2 className="zero-gap-title">{t("zeroGap.empty.title")}</h2>
                <p className="card-meta zero-gap-meta">{t("zeroGap.empty.body")}</p>
                <Button variant="primary" block onClick={() => navigateTo("/tanam/baharu")}>
                  {t("zeroGap.empty.cta")}
                </Button>
              </>
            )}
          </section>
        </div>

        <div className="hari-ini-column hari-ini-column--side">
          <Section
            title={t("sections.batches")}
            action={<TextLink to="/tanam" className="section-action">{t("batches.viewAll")}</TextLink>}
          >
            <div
              className={activeBatches.length > 0 ? "card list--divided batch-list" : "card batch-list"}
              data-testid="batch-list"
            >
              {activeBatches.length === 0 ? (
                <div className="batch-list-empty">
                  <h3 className="batch-list-empty-title">{t("batches.empty.title")}</h3>
                  <p className="batch-list-empty-body">{t("batches.empty.body")}</p>
                  <Button variant="secondary" onClick={() => navigateTo("/tanam/baharu")}>
                    {t("batches.empty.cta")}
                  </Button>
                </div>
              ) : (
                activeBatches.map((batch) => (
                  <BatchRow key={batch.id} batch={batch} showSystem />
                ))
              )}
            </div>
          </Section>

          <Section title={t("sections.activity")}>
            <div
              className={recentLogs.length > 0 ? "card list--divided activity-list" : "activity-list"}
              data-testid="activity-list"
            >
              {recentLogs.length === 0 ? (
                <Note tone="inset" title={t("activity.empty.title")}>
                  {t("activity.empty.body")}
                </Note>
              ) : (
                recentLogs.map((log) => (
                  <Row
                    key={log.id}
                    as="link"
                    to={`/batch/${log.batchId}`}
                    tile={<CropIcon crop={log.crop} size={20} />}
                    title={logTypeLabel(log.logType)}
                    sub={t("activity.entry", {
                      crop: cropName(log.crop, locale),
                      system: log.systemName,
                    })}
                    value={activityTime(log.createdAt)}
                    note={
                      log.aiHealthStatus ? (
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
                      ) : null
                    }
                    chevron
                  />
                ))
              )}
            </div>
          </Section>
        </div>
      </div>

      {data.stats.activeBatches > 0 ? <PushPrompt variant="card" /> : null}

      <Note tone="inset" title={t("guide.title")}>
        {t("guide.body")}{" "}
        {guideSystemId ? <TextLink to={`/sistem/${guideSystemId}`}>{t("guide.link")}</TextLink> : null}
      </Note>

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
              <Note tone="leaf">
                {t("tasks.harvestSheet.nextSow", { date: formatDate(harvestBatch.nextGerminateAt, locale) })}
              </Note>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
