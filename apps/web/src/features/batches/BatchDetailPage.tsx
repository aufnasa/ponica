import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import type { Locale } from "@ponica/shared";
import { abTopUpSchema, computeBatchDates, cropName, nextStage } from "@ponica/shared";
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
  useLogs,
  useNow,
} from "./shell";
import {
  Badge,
  Button,
  Card,
  CardBody,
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
  Skeleton,
  StageStepper,
  Textarea,
  TextLink,
} from "./ui";
import { ABDueRow } from "./ABDueRow";
import { LogTimeline } from "./LogTimeline";
import { stageLabelKey, useLocale } from "./labels";
import { BasketIcon, CameraIcon, DropIcon, MoreIcon, SproutIcon } from "./icons";
import "./batch.css";

/**
 * Batch detail (§8.3): header, stage stepper, real dates, overlap timeline when a next crop
 * exists, log timeline, sticky footer (Top-up AB + Imbas AI) and the overflow menu sheets.
 * Every date comes from the API or `computeBatchDates` — nothing is calculated in the view.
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

  const [menuOpen, setMenuOpen] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);
  const [harvestOpen, setHarvestOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [abError, setAbError] = useState<string | null>(null);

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

  if (batchQuery.isLoading) {
    return (
      <div className="page page-batch" data-testid="page-batch">
        <PageHead title={t("loading")} backTo="/tanam" />
        <Skeleton lines={5} />
        <Skeleton lines={4} />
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
  const cancelErrorText = cancel.error
    ? cancel.error instanceof ApiError && cancel.error.code === "INVALID_INPUT"
      ? t("cancel.notActive")
      : tc("errors.generic")
    : null;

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
          setCancelOpen(false);
          navigateTo("/tanam");
        },
      },
    );
  }

  return (
    <div className="page page-batch" data-testid="page-batch">
      <PageHead
        title={cropName(batch.crop, locale)}
        backTo="/tanam"
        action={
          active ? (
            <IconButton
              label={t("menu.trigger")}
              icon={<MoreIcon />}
              onClick={() => setMenuOpen(true)}
              data-testid="batch-menu"
            />
          ) : undefined
        }
      />

      <div className="wb-batch-meta">
        <MethodChip method={batch.system.method} />
        <TextLink to={`/sistem/${batch.system.id}`}>{batch.system.name}</TextLink>
        <span className="wb-batch-slots">{formatSlotCount(batch.slotsUsed, batch.system.totalSlots, locale)}</span>
        {!active ? (
          <Badge tone="neutral">{batch.status === "completed" ? tc("status.done") : tc("status.cancelled")}</Badge>
        ) : null}
      </div>

      <Card className="wb-batch-stage">
        <CardBody>
          <StageStepper stage={batch.stage} stageChangedAt={batch.stageChangedAt} />
        </CardBody>
      </Card>

      {!active ? (
        <Note tone="inset">{batch.status === "completed" ? t("completedNote") : t("cancelledNote")}</Note>
      ) : null}

      <Section title={t("dates.title")}>
        <Card>
          <CardBody>
            <dl className="wb-batch-dates">
            <DateRow label={t("dates.started")} ts={batch.startedAt} locale={locale} now={now} showRelative={false} />
            <DateRow
              label={t("dates.transplant")}
              ts={transplantAt}
              locale={locale}
              now={now}
              emptyLabel={t("dates.notPlanned")}
              showRelative={transplantExpected}
              note={transplantExpected ? t("dates.transplantExpected") : undefined}
            />
            <DateRow label={t("dates.harvest")} ts={batch.expectedHarvestAt} locale={locale} now={now} />
            <DateRow
              label={t("dates.nextGerminate")}
              ts={batch.nextGerminateAt}
              locale={locale}
              now={now}
              emptyLabel={t("dates.notPlanned")}
              note={
                batch.childBatchId !== null ? (
                  <>
                    {t("dates.childStarted")}{" "}
                    <TextLink to={`/batch/${batch.childBatchId}`}>{t("dates.viewChild")}</TextLink>
                  </>
                ) : undefined
              }
            />
            </dl>
          </CardBody>
        </Card>
        <ABDueRow nextAbDueAt={batch.nextAbDueAt} lastTopUpAt={lastTopUpAt} now={now} onTopUp={openTopUp} />
      </Section>

      {active && overlapNext !== null ? (
        <Section title={t("overlap.title")}>
          <p className="wb-section-hint">{t("overlap.description")}</p>
          <OverlapTimeline
            current={{ crop: batch.crop, startAt: batch.startedAt, harvestAt: batch.expectedHarvestAt }}
            next={overlapNext}
            now={now}
            variant="full"
          />
        </Section>
      ) : null}

      {logsQuery.isLoading ? (
        <Skeleton lines={5} />
      ) : logsQuery.isError ? (
        <ErrorState
          error={logsQuery.error}
          onRetry={() => {
            void logsQuery.refetch();
          }}
        />
      ) : (
        <LogTimeline logs={logs} now={now} onScan={() => navigateTo(`/batch/${batchId}/scan`)} />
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
          <div className="wb-sheet-actions">
            <Button variant="ghost" block onClick={closeTopUp}>
              {tc("actions.cancel")}
            </Button>
            <Button variant="primary" block loading={topUp.isPending} onClick={submitTopUp}>
              {t("ab.confirm")}
            </Button>
          </div>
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
        onClose={() => setMenuOpen(false)}
        title={t("menu.title")}
        description={t("menu.description")}
        footer={
          <Button variant="ghost" block onClick={() => setMenuOpen(false)}>
            {tc("actions.close")}
          </Button>
        }
      >
        <div className="wb-batch-menu">
          {next !== null ? (
            <Button
              variant="secondary"
              block
              icon={<SproutIcon />}
              onClick={() => {
                setMenuOpen(false);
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
              setMenuOpen(false);
              setHarvestOpen(true);
            }}
          >
            {t("menu.harvest")}
          </Button>
          <Button
            variant="danger"
            block
            onClick={() => {
              setMenuOpen(false);
              setCancelOpen(true);
            }}
          >
            {t("menu.cancel")}
          </Button>
        </div>
      </Sheet>

      <Sheet
        open={stageOpen}
        onClose={() => setStageOpen(false)}
        title={t("stageSheet.title")}
        footer={
          <div className="wb-sheet-actions">
            <Button variant="ghost" block onClick={() => setStageOpen(false)}>
              {tc("actions.cancel")}
            </Button>
            <Button variant="primary" block disabled={next === null} loading={advance.isPending} onClick={confirmStage}>
              {next !== null
                ? t("stageSheet.confirm", { to: tc(stageLabelKey(next)) })
                : tc("actions.close")}
            </Button>
          </div>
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
          <div className="wb-sheet-actions">
            <Button variant="ghost" block onClick={() => setHarvestOpen(false)}>
              {tc("actions.cancel")}
            </Button>
            <Button variant="primary" block loading={advance.isPending} onClick={confirmHarvest}>
              {t("harvest.confirm")}
            </Button>
          </div>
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

      <Sheet
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={t("cancel.title")}
        footer={
          <div className="wb-sheet-actions">
            <Button variant="ghost" block onClick={() => setCancelOpen(false)}>
              {tc("actions.close")}
            </Button>
            <Button variant="danger" block loading={cancel.isPending} onClick={confirmCancel}>
              {t("cancel.confirm")}
            </Button>
          </div>
        }
      >
        <div className="wb-batch-sheet-body">
          <p className="wb-batch-sheet-copy">{t("cancel.description")}</p>
          {cancelErrorText !== null ? <Note tone="danger">{cancelErrorText}</Note> : null}
        </div>
      </Sheet>
    </div>
  );
}

interface DateRowProps {
  label: string;
  ts: number | null;
  locale: Locale;
  now: number;
  emptyLabel?: string;
  showRelative?: boolean;
  note?: ReactNode;
}

function DateRow({ label, ts, locale, now, emptyLabel, showRelative = true, note }: DateRowProps) {
  return (
    <div className="wb-batch-date">
      <dt className="wb-batch-date-label">{label}</dt>
      <dd className="wb-batch-date-value">
        {ts === null ? (
          <span className="wb-batch-date-empty">{emptyLabel ?? "—"}</span>
        ) : (
          <>
            <span className="wb-batch-date-abs">{formatDate(ts, locale)}</span>
            {showRelative ? (
              <span className="wb-batch-date-rel">{formatRelativeDay(ts, locale, now)}</span>
            ) : null}
          </>
        )}
        {note !== undefined ? <span className="wb-batch-date-note">{note}</span> : null}
      </dd>
    </div>
  );
}
