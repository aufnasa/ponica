import { useEffect, useMemo, useRef, useState } from "react";
import { STAGES, abTopUpSchema, computeBatchDates, cropName, nextStage, stageIndex } from "@ponica/shared";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  formatDate,
  formatRelativeDay,
  formatSlotCount,
  navigateTo,
  useAbTopUp,
  useAdvanceStage,
  useBatch,
  useBatchId,
  useCancelBatch,
  useDeleteLog,
  useLogs,
  useNow,
} from "./shell";
import {
  AppLink,
  Badge,
  Button,
  Card,
  CardBody,
  CropIcon,
  ErrorState,
  Field,
  IconButton,
  Input,
  MethodChip,
  Note,
  OverlapTimeline,
  PageHead,
  Section,
  Sheet,
  SkeletonRows,
  StageStepper,
  Stat,
  Textarea,
  TextLink,
} from "./ui";
import { ABDueRow } from "./ABDueRow";
import { LogTimeline } from "./LogTimeline";
import { stageLabelKey, useLocale } from "./labels";
import { BackIcon, BasketIcon, CameraIcon, DropIcon, MoreIcon, SproutIcon, TrashIcon } from "./icons";
import "./batch.css";

/**
 * Batch detail (§8.3): identity header, ink summary instrument, stage stepper, AB due row,
 * overlap timeline when a next crop exists, ledger log, sticky footer (Top-up AB + Imbas AI)
 * and the action sheets. Every date comes from the API or `computeBatchDates` — nothing is
 * calculated in the view.
 */
export default function BatchDetailPage() {
  const batchId = useBatchId();
  const { t } = useTranslation("batch");
  const { t: tc } = useTranslation("common");
  const locale = useLocale();
  const now = useNow();

  const batchQuery = useBatch(batchId);
  const logsQuery = useLogs(batchId);
  const advance = useAdvanceStage();
  const topUp = useAbTopUp();
  const cancel = useCancelBatch();
  const deleteLog = useDeleteLog(batchId);

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuConfirm, setMenuConfirm] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);
  const [harvestOpen, setHarvestOpen] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [abError, setAbError] = useState<string | null>(null);
  const confirmActionsRef = useRef<HTMLDivElement | null>(null);

  const batch = batchQuery.data?.batch ?? null;
  const logs = useMemo(() => logsQuery.data?.logs ?? [], [logsQuery.data]);

  const lastTopUpAt = useMemo(
    () =>
      logs.reduce<number | null>((latest, log) => {
        if (log.logType !== "ab_topup") return latest;
        return latest === null || log.createdAt > latest ? log.createdAt : latest;
      }, null),
    [logs],
  );

  const schedule = useMemo(
    () =>
      batch === null
        ? null
        : computeBatchDates({ startedAt: batch.startedAt, crop: batch.crop, nextCrop: batch.nextCrop }),
    [batch],
  );

  const overlapNext = useMemo(() => {
    if (batch === null || batch.nextCrop === null || batch.nextGerminateAt === null) return null;
    const nextSchedule = computeBatchDates({ startedAt: batch.nextGerminateAt, crop: batch.nextCrop });
    return {
      crop: batch.nextCrop,
      germinateAt: batch.nextGerminateAt,
      harvestAt: nextSchedule.expectedHarvestAt,
    };
  }, [batch]);

  // The inline destructive confirm replaces the menu list; keep keyboard focus on
  // whichever control now owns the decision instead of dropping it to <body>.
  useEffect(() => {
    if (!menuOpen || !menuConfirm) return;
    const actions = confirmActionsRef.current;
    actions?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [menuConfirm, menuOpen]);

  function closeMenu() {
    setMenuOpen(false);
    setMenuConfirm(false);
  }

  function openTopUp() {
    setAbError(null);
    setTopUpOpen(true);
  }

  function closeTopUp() {
    setTopUpOpen(false);
    setAbError(null);
  }

  function submitTopUp() {
    const amountText = amount.trim();
    const amountMl = amountText === "" ? undefined : Number(amountText);
    const parsed = abTopUpSchema.safeParse({
      amountMl,
      note: note.trim() === "" ? undefined : note.trim(),
    });
    if (!parsed.success) {
      setAbError(t("ab.invalidAmount"));
      return;
    }
    setAbError(null);
    topUp.mutate(
      { batchId, ...parsed.data },
      {
        onSuccess: () => {
          setTopUpOpen(false);
          setAmount("");
          setNote("");
        },
      },
    );
  }

  function confirmStage() {
    if (next === null) return;
    advance.mutate(
      { batchId, stage: next },
      {
        onSuccess: () => setStageOpen(false),
      },
    );
  }

  function confirmHarvest() {
    advance.mutate(
      { batchId, stage: "harvested" },
      {
        onSuccess: () => setHarvestOpen(false),
      },
    );
  }

  function confirmCancel() {
    cancel.mutate(
      { batchId },
      {
        onSuccess: () => {
          closeMenu();
          navigateTo("/tanam");
        },
      },
    );
  }

  if (batchQuery.isLoading) {
    return (
      <div className="page page-batch" data-testid="page-batch">
        <PageHead title={t("loading")} backTo="/tanam" />
        <div className="card">
          <div className="card-body">
            <SkeletonRows rows={2} tile={false} />
          </div>
        </div>
        <div className="card">
          <SkeletonRows rows={3} />
        </div>
      </div>
    );
  }

  if (batch === null) {
    return (
      <div className="page page-batch" data-testid="page-batch">
        <PageHead title={t("error.title")} backTo="/tanam" />
        <ErrorState
          error={batchQuery.error}
          onRetry={() => {
            void batchQuery.refetch();
          }}
        />
      </div>
    );
  }

  const active = batch.status === "active";
  const next = nextStage(batch.stage);
  const transplantAt = batch.transplantedAt ?? schedule?.stageDates.seedlingAt ?? null;
  const transplantExpected = batch.transplantedAt === null;
  const statusLabel = active
    ? tc("status.active")
    : batch.status === "completed"
      ? tc("status.done")
      : tc("status.cancelled");
  const stageProgress = Math.round((stageIndex(batch.stage) / (STAGES.length - 1)) * 100);
  const cancelErrorText = cancel.error
    ? cancel.error instanceof ApiError && cancel.error.code === "INVALID_INPUT"
      ? t("cancel.notActive")
      : tc("errors.generic")
    : null;

  return (
    <div className="page page-batch" data-testid="page-batch">
      <header className="page-head wb-batch-head">
        <div className="page-head-main">
          <AppLink to="/tanam" className="page-back">
            <BackIcon />
            <span>{tc("actions.back")}</span>
          </AppLink>

          <div className="wb-batch-identity">
            <CropIcon crop={batch.crop} size={52} className="wb-batch-ident-icon" />
            <div className="wb-batch-identity-text">
              <div className="chip-list">
                <MethodChip method={batch.system.method} />
                <span className="chip chip--plain num">
                  {formatSlotCount(batch.slotsUsed, batch.system.totalSlots, locale)}
                </span>
                {!active ? <Badge tone="neutral">{statusLabel}</Badge> : null}
              </div>
              <h1 className="page-title">{cropName(batch.crop, locale)}</h1>
              <p className="page-sub">
                <span>{tc(`methods.${batch.system.method}`)}</span>
                <span className="wb-batch-dot" aria-hidden="true">
                  ·
                </span>
                <TextLink to={`/sistem/${batch.system.id}`} className="wb-batch-system">
                  {batch.system.name}
                </TextLink>
              </p>
            </div>
            {active ? (
              <IconButton
                label={t("menu.trigger")}
                icon={<MoreIcon />}
                onClick={() => setMenuOpen(true)}
                className="wb-batch-menu-btn"
                data-testid="batch-menu"
              />
            ) : null}
          </div>
        </div>
      </header>

      <Card ink className="wb-batch-summary">
        <CardBody>
          <div className="wb-batch-summary-head">
            <p className="wb-batch-summary-label">{t("dates.title")}</p>
            <span className={active ? "wb-batch-status is-active" : "wb-batch-status"}>
              {statusLabel}
            </span>
          </div>

          <div className="stat-grid wb-batch-stats on-ink">
            <Stat
              label={t("dates.started")}
              value={formatDate(batch.startedAt, locale)}
              hint={formatRelativeDay(batch.startedAt, locale, now)}
            />
            <Stat
              label={t("dates.transplant")}
              value={
                transplantAt === null ? t("dates.notPlanned") : formatDate(transplantAt, locale)
              }
              hint={transplantExpected ? t("dates.transplantExpected") : undefined}
            />
            <Stat
              label={t("dates.harvest")}
              value={
                batch.expectedHarvestAt === null
                  ? t("dates.notPlanned")
                  : formatDate(batch.expectedHarvestAt, locale)
              }
              hint={
                batch.expectedHarvestAt === null
                  ? undefined
                  : formatRelativeDay(batch.expectedHarvestAt, locale, now)
              }
            />
            <Stat
              label={t("add.date.slotsLine")}
              value={formatSlotCount(batch.slotsUsed, batch.system.totalSlots, locale)}
              hint={t("add.system.freeSlots", {
                free: Math.max(0, batch.system.totalSlots - batch.slotsUsed),
                total: batch.system.totalSlots,
              })}
            />
          </div>

          <div className="wb-batch-growth" aria-hidden="true">
            <div className="wb-batch-growth-head">
              <span>{tc(stageLabelKey(batch.stage))}</span>
              <span className="num">{stageProgress}%</span>
            </div>
            <span className="wb-batch-growth-track">
              <span className="wb-batch-growth-fill" style={{ width: `${stageProgress}%` }} />
            </span>
          </div>

          {batch.nextGerminateAt !== null ? (
            <div className="wb-batch-next">
              <span className="wb-batch-next-label">{t("dates.nextGerminate")}</span>
              <span className="wb-batch-next-value num">
                {formatDate(batch.nextGerminateAt, locale)}
              </span>
              {batch.childBatchId !== null ? (
                <TextLink to={`/batch/${batch.childBatchId}`} className="wb-batch-next-link">
                  {t("dates.viewChild")}
                </TextLink>
              ) : null}
            </div>
          ) : null}
        </CardBody>
      </Card>

      {!active ? (
        <Note tone="inset">
          {batch.status === "completed" ? t("completedNote") : t("cancelledNote")}
        </Note>
      ) : null}

      <section className="section" aria-labelledby="batch-stage-title">
        <h2 className="sr-only" id="batch-stage-title">
          {tc(stageLabelKey(batch.stage))}
        </h2>
        <Card>
          <CardBody>
            <StageStepper stage={batch.stage} stageChangedAt={batch.stageChangedAt} />
          </CardBody>
        </Card>
      </section>

      <ABDueRow nextAbDueAt={batch.nextAbDueAt} lastTopUpAt={lastTopUpAt} now={now} onTopUp={openTopUp} />

      {active && overlapNext !== null ? (
        <Section title={t("overlap.title")}>
          <p className="wb-section-hint">{t("overlap.description")}</p>
          <Card>
            <CardBody>
              <OverlapTimeline
                current={{ crop: batch.crop, startAt: batch.startedAt, harvestAt: batch.expectedHarvestAt }}
                next={overlapNext}
                now={now}
                variant="full"
              />
            </CardBody>
          </Card>
        </Section>
      ) : null}

      {logsQuery.isLoading ? (
        <div className="card">
          <SkeletonRows rows={3} tile={false} figure={false} />
        </div>
      ) : logsQuery.isError ? (
        <ErrorState
          error={logsQuery.error}
          onRetry={() => {
            void logsQuery.refetch();
          }}
        />
      ) : (
        <LogTimeline
          logs={logs}
          now={now}
          onScan={() => navigateTo(`/batch/${batchId}/scan`)}
          onDelete={(logId) => deleteLog.mutateAsync(logId)}
        />
      )}

      {active ? (
        <div className="wb-batch-foot sticky-foot">
          <Button
            variant="secondary"
            block
            icon={<DropIcon />}
            onClick={openTopUp}
            data-testid="ab-topup"
          >
            {t("footer.topUp")}
          </Button>
          <Button
            variant="primary"
            block
            icon={<CameraIcon />}
            onClick={() => navigateTo(`/batch/${batchId}/scan`)}
            data-testid="ai-scan"
          >
            {t("footer.scan")}
          </Button>
        </div>
      ) : null}

      <Sheet
        open={topUpOpen}
        onClose={closeTopUp}
        title={t("ab.sheetTitle")}
        description={t("ab.sheetDescription")}
        footer={
          <>
            <Button variant="ghost" block onClick={closeTopUp}>
              {tc("actions.cancel")}
            </Button>
            <Button variant="primary" block loading={topUp.isPending} onClick={submitTopUp}>
              {t("ab.confirm")}
            </Button>
          </>
        }
      >
        <div className="wb-batch-sheet-form">
          <Field
            label={t("ab.amountLabel")}
            htmlFor="batch-ab-amount"
            hint={t("ab.amountHint")}
            error={abError ?? undefined}
          >
            <Input
              id="batch-ab-amount"
              type="number"
              inputMode="numeric"
              min={1}
              max={100000}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </Field>
          <Field label={t("ab.noteLabel")} htmlFor="batch-ab-note">
            <Textarea
              id="batch-ab-note"
              rows={3}
              maxLength={300}
              value={note}
              placeholder={t("ab.notePlaceholder")}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
        </div>
      </Sheet>

      <Sheet
        open={menuOpen}
        onClose={closeMenu}
        title={t("menu.title")}
        description={t("menu.description")}
        footer={
          <Button variant="ghost" block onClick={closeMenu}>
            {tc("actions.close")}
          </Button>
        }
      >
        {menuConfirm ? (
          <div className="wb-sheet-confirm">
            <div className="wb-sheet-confirm-text" role="alert">
              <p className="wb-sheet-confirm-title">{t("cancel.title")}</p>
              <p className="wb-sheet-confirm-note">{t("cancel.description")}</p>
              {cancelErrorText !== null ? <Note tone="danger">{cancelErrorText}</Note> : null}
            </div>
            <div
              ref={confirmActionsRef}
              className="wb-sheet-confirm-actions"
              role="group"
              aria-label={t("cancel.title")}
            >
              <Button variant="secondary" block onClick={() => setMenuConfirm(false)}>
                {tc("actions.cancel")}
              </Button>
              <Button variant="danger" block loading={cancel.isPending} onClick={confirmCancel}>
                {t("cancel.confirm")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="wb-batch-menu">
            {next !== null ? (
              <Button
                variant="secondary"
                block
                icon={<SproutIcon />}
                onClick={() => {
                  closeMenu();
                  setStageOpen(true);
                }}
              >
                {t("menu.changeStage")}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              block
              icon={<BasketIcon />}
              onClick={() => {
                closeMenu();
                setHarvestOpen(true);
              }}
            >
              {t("menu.harvest")}
            </Button>
            <div className="wb-batch-menu-divider" role="presentation" />
            <Button
              variant="danger"
              block
              icon={<TrashIcon />}
              onClick={() => setMenuConfirm(true)}
            >
              {t("menu.cancel")}
            </Button>
          </div>
        )}
      </Sheet>

      <Sheet
        open={stageOpen}
        onClose={() => setStageOpen(false)}
        title={t("stageSheet.title")}
        footer={
          <>
            <Button variant="ghost" block onClick={() => setStageOpen(false)}>
              {tc("actions.cancel")}
            </Button>
            <Button
              variant="primary"
              block
              disabled={next === null}
              loading={advance.isPending}
              onClick={confirmStage}
            >
              {next !== null
                ? t("stageSheet.confirm", { to: tc(stageLabelKey(next)) })
                : tc("actions.close")}
            </Button>
          </>
        }
      >
        <div className="wb-batch-sheet-body">
          <p className="wb-batch-sheet-copy">
            {next !== null
              ? t("stageSheet.description", {
                  from: tc(stageLabelKey(batch.stage)),
                  to: tc(stageLabelKey(next)),
                })
              : t("stageSheet.noNextStage")}
          </p>
        </div>
      </Sheet>

      <Sheet
        open={harvestOpen}
        data-testid="harvest-confirm"
        onClose={() => setHarvestOpen(false)}
        title={t("harvest.title")}
        footer={
          <>
            <Button variant="ghost" block onClick={() => setHarvestOpen(false)}>
              {tc("actions.cancel")}
            </Button>
            <Button variant="primary" block loading={advance.isPending} onClick={confirmHarvest}>
              {t("harvest.confirm")}
            </Button>
          </>
        }
      >
        <div className="wb-batch-sheet-body">
          <p className="wb-batch-sheet-copy">
            {batch.nextGerminateAt !== null
              ? t("harvest.description", {
                  slots: formatSlotCount(batch.slotsUsed, batch.system.totalSlots, locale),
                  date: formatDate(batch.nextGerminateAt, locale),
                })
              : t("harvest.descriptionNoDate", {
                  slots: formatSlotCount(batch.slotsUsed, batch.system.totalSlots, locale),
                })}
          </p>
        </div>
      </Sheet>
    </div>
  );
}
