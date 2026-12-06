import { useState } from "react";
import { useLocale, useTranslation } from "@/lib/i18n";
import { formatDate, formatDays, formatRelativeDay, formatSlotCount, useNow } from "@/lib/format";
import { useDeleteSystem, useSystem, useUpdateSystem } from "@/lib/hooks";
import { navigateTo, useSystemId } from "@/router";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Note,
  PageHead,
  Row,
  Section,
  Segmented,
  Sheet,
  Skeleton,
  Stat,
  Stepper,
} from "@/components/ui";
import { BatchRow, MethodChip, SlotGrid } from "@/components/product";
import { METHOD_IDS, METHOD_PRESETS, cropName } from "@ponica/shared";
import type { HydroMethod, Locale } from "@ponica/shared";
import { validateUpdateSystem } from "./systemForm";
import type { SystemFormErrorKey, SystemFormErrors } from "./systemForm";
import "./SystemDetailPage.css";

const EDIT_FORM_ID = "system-edit-form";

export default function SystemDetailPage() {
  const systemId = useSystemId();
  const { t } = useTranslation("systems");
  const locale: Locale = useLocale();
  const now = useNow(60_000);
  const systemQuery = useSystem(systemId);
  const updateSystem = useUpdateSystem();
  const deleteSystem = useDeleteSystem();

  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [name, setName] = useState("");
  const [method, setMethod] = useState<HydroMethod>("kratky");
  const [totalSlots, setTotalSlots] = useState(1);
  const [abIntervalDays, setAbIntervalDays] = useState<number>(
    METHOD_PRESETS.kratky.defaultAbIntervalDays,
  );
  const [errors, setErrors] = useState<SystemFormErrors>({});

  const data = systemQuery.data;
  const system = data?.system ?? null;
  const batches = data?.batches ?? [];
  const activeBatches = batches.filter((batch) => batch.status === "active");
  const finishedBatches = batches.filter((batch) => batch.status !== "active");
  const preset = system ? METHOD_PRESETS[system.method] : null;
  const freeSlots = system ? system.totalSlots - system.slotsUsed : 0;
  const nextAb = activeBatches
    .flatMap((batch) =>
      batch.nextAbDueAt === null ? [] : [{ batch, dueAt: batch.nextAbDueAt }],
    )
    .sort((left, right) => left.dueAt - right.dueAt)[0] ?? null;

  function errorLabel(key: SystemFormErrorKey): string {
    switch (key) {
      case "nameRequired":
        return t("form.errors.nameRequired");
      case "nameTooLong":
        return t("form.errors.nameTooLong");
      case "slotsRange":
        return t("form.errors.slotsRange");
      case "abIntervalRange":
        return t("form.errors.abIntervalRange");
    }
  }

  function openEdit() {
    if (!system) return;
    setName(system.name);
    setMethod(system.method);
    setTotalSlots(system.totalSlots);
    setAbIntervalDays(system.defaultAbIntervalDays);
    setErrors({});
    setEditOpen(true);
  }

  function closeEdit() {
    setEditOpen(false);
  }

  function changeMethod(next: HydroMethod) {
    setMethod(next);
    setAbIntervalDays(METHOD_PRESETS[next].defaultAbIntervalDays);
    setErrors((current) => ({ ...current, method: undefined }));
  }

  function submitEdit() {
    if (!system) return;
    const { input, errors: nextErrors } = validateUpdateSystem({
      name,
      method,
      totalSlots,
      abIntervalDays,
    });
    if (!input) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    updateSystem.mutate(
      { id: system.id, ...input },
      {
        onSuccess: () => {
          closeEdit();
        },
      },
    );
  }

  function addBatch() {
    navigateTo(`/tanam/baharu?systemId=${systemId}`);
  }

  const head = (
    <PageHead
      title={system?.name ?? t("title")}
      sub={
        system ? (
          <span className="system-detail-sub">
            <MethodChip method={system.method} />
            <span>{formatSlotCount(system.slotsUsed, system.totalSlots, locale)}</span>
          </span>
        ) : undefined
      }
      backTo="/sistem"
      action={
        system ? (
          <Button variant="secondary" data-testid="system-edit" onClick={openEdit}>
            {t("detail.edit")}
          </Button>
        ) : undefined
      }
    />
  );

  const editSheet = system ? (
    <Sheet
      open={editOpen}
      onClose={closeEdit}
      title={t("form.editTitle")}
      description={t("form.editDescription")}
      footer={
        <>
          <Button variant="secondary" onClick={closeEdit}>
            {t("form.cancel")}
          </Button>
          <Button variant="primary" type="submit" form={EDIT_FORM_ID} loading={updateSystem.isPending}>
            {t("form.editSubmit")}
          </Button>
        </>
      }
    >
      <form
        id={EDIT_FORM_ID}
        className="systems-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submitEdit();
        }}
      >
        <Field label={t("form.name")} htmlFor="system-edit-name" error={errors.name ? errorLabel(errors.name) : undefined}>
          <Input
            id="system-edit-name"
            name="name"
            value={name}
            maxLength={60}
            autoComplete="off"
            placeholder={t("form.namePlaceholder")}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((current) => ({ ...current, name: undefined }));
            }}
          />
        </Field>

        <div className="systems-form-control">
          <Segmented
            name="method"
            value={method}
            label={t("form.method")}
            options={METHOD_IDS.map((id) => ({ value: id, label: METHOD_PRESETS[id].name }))}
            onChange={changeMethod}
          />
          <p className="field-hint">{t("form.methodHint")}</p>
        </div>

        <div className="systems-form-control">
          <Stepper
            id="system-edit-total-slots"
            label={t("form.totalSlots")}
            value={totalSlots}
            min={1}
            max={200}
            onChange={(next) => {
              setTotalSlots(next);
              setErrors((current) => ({ ...current, totalSlots: undefined }));
            }}
          />
          {errors.totalSlots ? (
            <p className="field-error">{errorLabel(errors.totalSlots)}</p>
          ) : (
            <p className="field-hint">{t("form.slotsUsedHint", { used: system.slotsUsed })}</p>
          )}
        </div>

        <div className="systems-form-control">
          <Stepper
            id="system-edit-ab-interval"
            label={t("form.abInterval")}
            value={abIntervalDays}
            min={1}
            max={60}
            suffix={t("form.daysSuffix")}
            onChange={(next) => {
              setAbIntervalDays(next);
              setErrors((current) => ({ ...current, abIntervalDays: undefined }));
            }}
          />
          {errors.abIntervalDays ? (
            <p className="field-error">{errorLabel(errors.abIntervalDays)}</p>
          ) : (
            <p className="field-hint">
              {t("form.abIntervalHint", {
                method: METHOD_PRESETS[method].name,
                days: formatDays(abIntervalDays, locale),
              })}
            </p>
          )}
        </div>
      </form>
    </Sheet>
  ) : null;

  if (systemQuery.isLoading) {
    return (
      <div className="page page-system-detail" data-testid="page-system-detail">
        {head}
        <div className="system-detail-skeleton" aria-busy="true">
          <Skeleton lines={2} height="6rem" />
          <Skeleton lines={3} />
          <Skeleton lines={3} />
        </div>
      </div>
    );
  }

  if (systemQuery.isError || !system || !preset) {
    return (
      <div className="page page-system-detail" data-testid="page-system-detail">
        {head}
        <ErrorState
          error={systemQuery.error}
          title={t("error.title")}
          onRetry={() => {
            void systemQuery.refetch();
          }}
        />
      </div>
    );
  }

  const guidanceText = locale === "en" ? preset.guidanceEn : preset.guidanceMs;
  const tagline = locale === "en" ? preset.taglineEn : preset.taglineMs;
  const checks = locale === "en" ? preset.checksEn : preset.checksMs;

  return (
    <div className="page page-system-detail" data-testid="page-system-detail">
      {head}

      <Section title={t("detail.sections.slots")}>
        <div className="card system-detail-slot-card">
          <SlotGrid
            totalSlots={system.totalSlots}
            batches={activeBatches.map((batch) => ({
              id: batch.id,
              crop: batch.crop,
              slotsUsed: batch.slotsUsed,
            }))}
            size="md"
            interactive={freeSlots > 0}
            onEmptySlot={addBatch}
            label={t("detail.slotGridLabel", { name: system.name })}
          />
        </div>
      </Section>

      <Section title={t("detail.sections.batches")}>
        <div className="system-batch-list" data-testid="system-batch-list">
          {batches.length === 0 ? (
            <EmptyState
              title={t("detail.batchesEmpty.title")}
              description={t("detail.batchesEmpty.body")}
              action={
                <Button variant="secondary" onClick={addBatch}>
                  {t("detail.batchesEmpty.cta")}
                </Button>
              }
            />
          ) : (
            <>
              {activeBatches.length > 0 ? (
                <div className="card list--divided system-batch-active">
                  {activeBatches.map((batch) => (
                    <BatchRow key={batch.id} batch={batch} />
                  ))}
                </div>
              ) : null}
              {finishedBatches.length > 0 ? (
                <>
                  <h3 className="finished-heading">{t("detail.finished")}</h3>
                  <div className="card list--divided system-batch-finished">
                    {finishedBatches.map((batch) => (
                      <Row
                        key={batch.id}
                        as="link"
                        to={`/batch/${batch.id}`}
                        title={cropName(batch.crop, locale)}
                        sub={formatDate(batch.expectedHarvestAt, locale)}
                        value={
                          <Badge tone={batch.status === "completed" ? "neutral" : "warn"}>
                            {batch.status === "completed"
                              ? t("detail.status.completed")
                              : t("detail.status.cancelled")}
                          </Badge>
                        }
                        chevron
                      />
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>
      </Section>

      <Section title={t("detail.sections.guidance", { method: preset.name })}>
        <div className="card guidance-card">
          <p className="guidance-tagline">
            <MethodChip method={system.method} />
            <span>{tagline}</span>
          </p>
          <p className="guidance-body">{guidanceText}</p>
          <h3 className="guidance-checks-title">{t("detail.checksTitle")}</h3>
          <ul className="guidance-list">
            {checks.map((check) => (
              <li key={check}>{check}</li>
            ))}
          </ul>
        </div>
      </Section>

      <Section title={t("detail.sections.ab")}>
        <div className="card ab-card">
          {nextAb ? (
            <Stat
              label={t("detail.nextAb")}
              value={formatRelativeDay(nextAb.dueAt, locale, now)}
              hint={t("detail.nextAbHint", {
                crop: cropName(nextAb.batch.crop, locale),
                date: formatDate(nextAb.dueAt, locale),
              })}
            />
          ) : (
            <>
              <p className="system-detail-muted">{t("detail.noAb")}</p>
              <p className="system-detail-hint">{t("detail.noAbHint")}</p>
            </>
          )}
        </div>
      </Section>

      <div className="system-detail-actions">
        <Button variant="primary" block onClick={addBatch}>
          {t("detail.addBatch")}
        </Button>
      </div>

      <Section title={t("detail.sections.delete")}>
        {confirmDelete ? (
          <Note tone="danger" title={t("detail.delete.confirmTitle", { name: system.name })}>
            <div className="delete-confirm">
              <p>
                {activeBatches.length > 0
                  ? t("detail.delete.body", { count: activeBatches.length })
                  : t("detail.delete.bodyZero")}
              </p>
              <div className="delete-actions">
                <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
                  {t("detail.delete.cancel")}
                </Button>
                <Button
                  variant="danger"
                  data-testid="system-delete-confirm"
                  loading={deleteSystem.isPending}
                  onClick={() => {
                    deleteSystem.mutate(
                      { id: system.id },
                      { onSuccess: () => navigateTo("/sistem") },
                    );
                  }}
                >
                  {t("detail.delete.confirm")}
                </Button>
              </div>
            </div>
          </Note>
        ) : (
          <Button variant="danger" data-testid="system-delete" onClick={() => setConfirmDelete(true)}>
            {t("detail.delete.action")}
          </Button>
        )}
      </Section>

      {editSheet}
    </div>
  );
}
