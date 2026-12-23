import { useState } from "react";
import type { CSSProperties } from "react";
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
  IconCheckCircle,
  IconPlus,
  Input,
  Note,
  PageHead,
  Row,
  Segmented,
  Sheet,
  Skeleton,
  SkeletonRows,
  Stat,
  Stepper,
} from "@/components/ui";
import { BatchRow, MethodChip, MethodIcon, SlotGrid } from "@/components/product";
import { METHOD_IDS, METHOD_PRESETS, cropName, slotOccupyingBatches } from "@ponica/shared";
import type { HydroMethod, Locale } from "@ponica/shared";
import { validateUpdateSystem } from "./systemForm";
import type { SystemFormErrorKey, SystemFormErrors } from "./systemForm";
import { slotPercent, systemToneClass } from "./systemTone";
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
  // The batch empty state carries its own add-batch action; the header keeps only
  // Edit while the list is empty (both buttons opened the same flow).
  const batchesEmpty = systemQuery.isSuccess && batches.length === 0;
  const activeBatches = batches.filter((batch) => batch.status === "active");
  const finishedBatches = batches.filter((batch) => batch.status !== "active");
  const preset = system ? METHOD_PRESETS[system.method] : null;
  const freeSlots = system ? system.totalSlots - system.slotsUsed : 0;
  const percentage = system ? slotPercent(system.slotsUsed, system.totalSlots) : 0;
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

  const tagline = preset ? (locale === "en" ? preset.taglineEn : preset.taglineMs) : "";

  const head = (
    <PageHead
      backTo="/sistem"
      title={
        system ? (
          <span className="system-identity">
            <span
              className={`icon-tile icon-tile--lg ${systemToneClass(system.method)}`}
              aria-hidden="true"
            >
              <MethodIcon method={system.method} />
            </span>
            <span className="system-identity-name">{system.name}</span>
          </span>
        ) : (
          t("title")
        )
      }
      sub={
        system ? (
          <span className="system-detail-sub">
            <MethodChip method={system.method} />
            <span className="system-detail-tagline">{tagline}</span>
          </span>
        ) : undefined
      }
      action={
        system ? (
          <>
            <Button variant="secondary" data-testid="system-edit" onClick={openEdit}>
              {t("detail.edit")}
            </Button>
            {batchesEmpty ? null : (
              <Button variant="primary" icon={<IconPlus />} onClick={addBatch}>
                {t("detail.addBatch")}
              </Button>
            )}
          </>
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
            enterKeyHint="done"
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
          <div className="card">
            <div className="card-body">
              <Skeleton lines={2} height="1.25rem" />
            </div>
          </div>
          <div className="card">
            <SkeletonRows rows={3} />
          </div>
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
  const checks = locale === "en" ? preset.checksEn : preset.checksMs;

  return (
    <div className="page page-system-detail" data-testid="page-system-detail">
      {head}

      <section className="section" aria-labelledby="system-summary-title">
        <h2 className="sr-only" id="system-summary-title">
          {t("detail.slotGridLabel", { name: system.name })}
        </h2>
        <div className="card">
          <div className="card-body system-summary">
            <div className="stat-grid">
              <Stat label={t("form.totalSlots")} value={system.totalSlots} />
              <Stat label={t("common:slot.used")} value={system.slotsUsed} />
              <Stat label={t("common:slot.free")} value={freeSlots} />
              <Stat
                label={t("detail.sections.batches")}
                value={batches.length}
                hint={t("list.activeBatches", { count: activeBatches.length })}
              />
            </div>

            <div className="system-usage">
              <div className="system-usage-head">
                <span className="system-usage-title">{t("detail.sections.slots")}</span>
              </div>
              <span className="progress progress--lg" aria-hidden="true">
                <span
                  className="progress-fill"
                  style={{ "--value": `${percentage}%` } as CSSProperties}
                />
              </span>
              <div className="progress-caption">
                <span>{formatSlotCount(system.slotsUsed, system.totalSlots, locale)}</span>
                <strong>{percentage}%</strong>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="system-slots-title">
        <div className="section-head">
          <h2 className="section-title" id="system-slots-title">
            {t("detail.sections.slots")}
          </h2>
          <span className="section-meta">
            {formatSlotCount(system.slotsUsed, system.totalSlots, locale)}
          </span>
        </div>
        <div className="card">
          <div className="card-body">
            <SlotGrid
              totalSlots={system.totalSlots}
              batches={slotOccupyingBatches(activeBatches).map((batch) => ({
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
        </div>
      </section>

      <section className="section" aria-labelledby="system-batches-title">
        <div className="section-head">
          <h2 className="section-title" id="system-batches-title">
            {t("detail.sections.batches")}
          </h2>
          <span className="section-meta">
            {t("list.activeBatches", { count: activeBatches.length })}
          </span>
        </div>
        <div className="system-batch-list" data-testid="system-batch-list">
          {batches.length === 0 ? (
            <div className="card">
              <EmptyState
                title={t("detail.batchesEmpty.title")}
                description={t("detail.batchesEmpty.body")}
                action={
                  <Button variant="secondary" onClick={addBatch}>
                    {t("detail.batchesEmpty.cta")}
                  </Button>
                }
              />
            </div>
          ) : (
            <>
              {activeBatches.length > 0 ? (
                <div className="card">
                  <div className="list list--divided">
                    {activeBatches.map((batch) => (
                      <BatchRow key={batch.id} batch={batch} />
                    ))}
                  </div>
                </div>
              ) : null}
              {finishedBatches.length > 0 ? (
                <div className="system-batch-group">
                  <div className="system-batch-group-head">
                    <h3 className="system-batch-group-title">{t("detail.finished")}</h3>
                    <span className="system-batch-group-meta">{finishedBatches.length}</span>
                  </div>
                  <div className="card">
                    <div className="list list--divided">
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
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>

      <section className="section" aria-labelledby="system-guidance-title">
        <div className="section-head">
          <h2 className="section-title" id="system-guidance-title">
            {t("detail.sections.guidance", { method: preset.name })}
          </h2>
        </div>
        <div className="card">
          <div className="card-body system-guide">
            <div className="system-guide-head">
              <span className={`icon-tile ${systemToneClass(system.method)}`} aria-hidden="true">
                <MethodIcon method={system.method} />
              </span>
              <p className="system-guide-tagline">
                {locale === "en" ? preset.taglineEn : preset.taglineMs}
              </p>
              <Badge tone="neutral" className="system-guide-fact">
                {t("detail.guideAbEvery", { days: preset.defaultAbIntervalDays })}
              </Badge>
            </div>
            <p className="system-guide-body">{guidanceText}</p>
            <div className="system-guide-checks">
              <h3 className="system-guide-checks-title">{t("detail.checksTitle")}</h3>
              <ul className="system-guide-list">
                {checks.map((check) => (
                  <li key={check} className="system-guide-check">
                    <IconCheckCircle className="system-guide-check-icon" aria-hidden="true" />
                    <span>{check}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="system-ab-title">
        <div className="section-head">
          <h2 className="section-title" id="system-ab-title">
            {t("detail.sections.ab")}
          </h2>
        </div>
        <div className="card">
          <div className="card-body system-ab">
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
                <p className="system-ab-title">{t("detail.noAb")}</p>
                <p className="system-ab-hint">{t("detail.noAbHint")}</p>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="system-delete-title">
        <div className="section-head">
          <h2 className="section-title" id="system-delete-title">
            {t("detail.sections.delete")}
          </h2>
        </div>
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
          <div className="system-delete-zone">
            <Button variant="danger" data-testid="system-delete" onClick={() => setConfirmDelete(true)}>
              {t("detail.delete.action")}
            </Button>
          </div>
        )}
      </section>

      {editSheet}
    </div>
  );
}
