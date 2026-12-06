import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { cropName } from "@ponica/shared";
import type { BatchView } from "@ponica/shared";
import { useLocale, useTranslation } from "@/lib/i18n";
import { useAbTopUp, useAddNote, useBatches } from "@/lib/hooks";
import { isOffline } from "@/lib/offline";
import { toast } from "@/lib/toast";
import { Button } from "../ui/Button";
import { CropIcon } from "../product/CropIcon";
import { MethodChip } from "../product/MethodChip";
import { EmptyState } from "../ui/EmptyState";
import { Field } from "../ui/Field";
import { Input } from "../ui/Input";
import { Note } from "../ui/Note";
import { Sheet } from "../ui/Sheet";
import { Textarea } from "../ui/Textarea";
import {
  IconChevronRight,
  IconDroplet,
  IconNote,
  IconPlant,
  IconScan,
} from "../ui/icons";

type QuickAction = "topUp" | "scan" | "note";
type SheetStep = "actions" | "pick" | QuickAction;

export interface QuickAddSheetProps {
  open: boolean;
  onClose(): void;
}

function BatchSummary({ batch }: { batch: BatchView }) {
  const locale = useLocale();
  return (
    <div className="row">
      <span className="row-tile">
        <CropIcon crop={batch.crop} size={36} />
      </span>
      <span className="row-text">
        <span className="row-title">{cropName(batch.crop, locale)}</span>
        <span className="row-sub">{batch.system.name}</span>
      </span>
      <span className="row-figure">
        <MethodChip method={batch.system.method} />
      </span>
    </div>
  );
}

/** `+ Rekod` quick actions: new batch, AB top-up, AI scan and a note. */
export function QuickAddSheet({ open, onClose }: QuickAddSheetProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const navigate = useNavigate();
  const batches = useBatches("active");
  const abTopUp = useAbTopUp({ suppressErrorToast: true });
  const addNote = useAddNote({ suppressErrorToast: true });

  const [step, setStep] = useState<SheetStep>("actions");
  const [pendingAction, setPendingAction] = useState<QuickAction | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep("actions");
    setPendingAction(null);
    setBatchId(null);
    setAmount("");
    setNote("");
    setAmountError(null);
    setNoteError(null);
  }, [open]);

  const activeBatches = batches.data?.batches ?? [];
  const selectedBatch = batchId ? activeBatches.find((batch) => batch.id === batchId) ?? null : null;

  const proceed = (action: QuickAction, batch: BatchView) => {
    if (action === "scan") {
      onClose();
      void navigate({ to: "/batch/$batchId/scan", params: { batchId: batch.id } });
      return;
    }
    setBatchId(batch.id);
    setStep(action);
  };

  const startFlow = (action: QuickAction) => {
    setPendingAction(action);
    if (activeBatches.length === 1) {
      const only = activeBatches[0];
      if (only) proceed(action, only);
      return;
    }
    setStep("pick");
  };

  const openNewBatch = () => {
    onClose();
    void navigate({ to: "/tanam/baharu" });
  };

  const closeSheet = onClose;

  const handleTopUp = async () => {
    if (!selectedBatch) return;
    const trimmed = amount.trim();
    const amountMl = trimmed === "" ? undefined : Number.parseInt(trimmed, 10);
    if (trimmed !== "" && (!Number.isFinite(amountMl) || (amountMl ?? 0) < 1)) {
      setAmountError(t("errors.invalidAmount"));
      return;
    }
    setAmountError(null);
    try {
      await abTopUp.mutateAsync({
        batchId: selectedBatch.id,
        ...(amountMl !== undefined ? { amountMl } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      if (!isOffline()) toast.success(t("quickAdd.topUpSuccess"));
      closeSheet();
    } catch {
      /* the inline note below shows the localized ApiError */
    }
  };

  const handleNote = async () => {
    if (!selectedBatch) return;
    const trimmed = note.trim();
    if (!trimmed) {
      setNoteError(t("errors.required"));
      return;
    }
    setNoteError(null);
    try {
      await addNote.mutateAsync({ batchId: selectedBatch.id, note: trimmed });
      if (!isOffline()) toast.success(t("quickAdd.noteSuccess"));
      closeSheet();
    } catch {
      /* the inline note below shows the localized ApiError */
    }
  };

  const renderPick = () => {
    if (batches.isLoading) {
      return <p className="muted">{t("a11y.loading")}</p>;
    }
    if (activeBatches.length === 0) {
      return (
        <EmptyState
          icon={<IconPlant />}
          title={t("quickAdd.noBatches")}
          description={t("quickAdd.noBatchesBody")}
          action={
            <Button variant="primary" onClick={openNewBatch}>
              {t("quickAdd.startBatch")}
            </Button>
          }
        />
      );
    }
    return (
      <div className="quick-batch-list">
        {activeBatches.map((batch) => (
          <button
            key={batch.id}
            type="button"
            className="row row--interactive"
            onClick={() => {
              if (pendingAction) proceed(pendingAction, batch);
            }}
          >
            <span className="row-tile">
              <CropIcon crop={batch.crop} size={36} />
            </span>
            <span className="row-text">
              <span className="row-title">{cropName(batch.crop, locale)}</span>
              <span className="row-sub">
                {batch.system.name} · {batch.slotsUsed}/{batch.system.totalSlots}
              </span>
            </span>
            <span className="row-chevron" aria-hidden="true">
              <IconChevronRight />
            </span>
          </button>
        ))}
      </div>
    );
  };

  const renderActions = () => (
    <div className="quick-actions">
      <button type="button" className="quick-action" onClick={openNewBatch}>
        <span className="icon-tile tone-leaf" aria-hidden="true">
          <IconPlant size={20} />
        </span>
        <span className="quick-action-text">
          <span className="quick-action-title">{t("quickAdd.batch")}</span>
          <span className="quick-action-sub">{t("quickAdd.batchSub")}</span>
        </span>
        <span className="quick-action-chevron" aria-hidden="true">
          <IconChevronRight />
        </span>
      </button>
      {(
        [
          { action: "topUp" as const, icon: <IconDroplet />, tile: "tone-water" },
          { action: "scan" as const, icon: <IconScan />, tile: "tone-sky" },
          { action: "note" as const, icon: <IconNote />, tile: "tone-slate" },
        ] as const
      ).map((item) => (
        <button
          key={item.action}
          type="button"
          className="quick-action"
          onClick={() => startFlow(item.action)}
        >
          <span className={`icon-tile ${item.tile}`} aria-hidden="true">
            {item.icon}
          </span>
          <span className="quick-action-text">
            <span className="quick-action-title">
              {item.action === "topUp"
                ? t("quickAdd.topUp")
                : item.action === "scan"
                  ? t("quickAdd.scan")
                  : t("quickAdd.note")}
            </span>
            <span className="quick-action-sub">
              {item.action === "topUp"
                ? t("quickAdd.topUpSub")
                : item.action === "scan"
                  ? t("quickAdd.scanSub")
                  : t("quickAdd.noteSub")}
            </span>
          </span>
          <span className="quick-action-chevron" aria-hidden="true">
            <IconChevronRight />
          </span>
        </button>
      ))}
    </div>
  );

  const title =
    step === "topUp"
      ? t("quickAdd.topUpTitle")
      : step === "note"
        ? t("quickAdd.noteTitle")
        : step === "pick"
          ? t("quickAdd.chooseBatch")
          : t("quickAdd.title");

  const description =
    step === "topUp"
      ? t("quickAdd.topUpDescription", {
          crop: selectedBatch ? cropName(selectedBatch.crop, locale) : "",
        })
      : step === "note"
        ? t("quickAdd.noteDescription", {
            crop: selectedBatch ? cropName(selectedBatch.crop, locale) : "",
          })
        : step === "pick"
          ? t("quickAdd.chooseBatchSub")
          : t("quickAdd.description");

  const footer =
    step === "pick" ? (
      <Button variant="secondary" onClick={() => setStep("actions")}>
        {t("quickAdd.backToActions")}
      </Button>
    ) : step === "topUp" ? (
      <>
        <Button variant="ghost" onClick={() => setStep("pick")}>
          {t("actions.back")}
        </Button>
        <Button variant="primary" onClick={handleTopUp} loading={abTopUp.isPending}>
          {t("quickAdd.topUpSave")}
        </Button>
      </>
    ) : step === "note" ? (
      <>
        <Button variant="ghost" onClick={() => setStep("pick")}>
          {t("actions.back")}
        </Button>
        <Button variant="primary" onClick={handleNote} loading={addNote.isPending}>
          {t("quickAdd.noteSave")}
        </Button>
      </>
    ) : undefined;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={footer}
      data-testid="quick-add-sheet"
    >
      {step === "actions" ? renderActions() : null}
      {step === "pick" ? renderPick() : null}
      {step === "topUp" && selectedBatch ? (
        <div className="stack">
          <BatchSummary batch={selectedBatch} />
          <Field
            label={t("quickAdd.topUpAmount")}
            htmlFor="quick-topup-amount"
            error={amountError ?? undefined}
          >
            <Input
              id="quick-topup-amount"
              type="number"
              inputMode="numeric"
              min={1}
              placeholder={t("units.ml")}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </Field>
          <Field label={t("quickAdd.topUpNote")} htmlFor="quick-topup-note">
            <Textarea
              id="quick-topup-note"
              value={note}
              maxLength={300}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
          {abTopUp.error ? <Note tone="danger">{abTopUp.error.message}</Note> : null}
        </div>
      ) : null}
      {step === "note" && selectedBatch ? (
        <div className="stack">
          <BatchSummary batch={selectedBatch} />
          <Field
            label={t("quickAdd.noteLabel")}
            htmlFor="quick-note"
            error={noteError ?? undefined}
          >
            <Textarea
              id="quick-note"
              value={note}
              maxLength={1000}
              placeholder={t("quickAdd.notePlaceholder")}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
          {addNote.error ? <Note tone="danger">{addNote.error.message}</Note> : null}
        </div>
      ) : null}
    </Sheet>
  );
}
