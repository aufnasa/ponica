import { useState } from "react";
import type { CSSProperties } from "react";
import { useLocale, useTranslation } from "@/lib/i18n";
import { formatDays, formatRelativeDay, formatSlotCount, useNow } from "@/lib/format";
import { useBatches, useCreateSystem, useSystems } from "@/lib/hooks";
import {
  AppLink,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  IconPlus,
  Input,
  Note,
  PageHead,
  Segmented,
  Sheet,
  Skeleton,
  Stepper,
} from "@/components/ui";
import { MethodChip, MethodIcon, SlotGrid } from "@/components/product";
import { METHOD_IDS, METHOD_PRESETS } from "@ponica/shared";
import type { HydroMethod, Locale } from "@ponica/shared";
import { validateCreateSystem } from "./systemForm";
import type { SystemFormErrorKey, SystemFormErrors } from "./systemForm";
import { slotPercent, systemToneClass } from "./systemTone";
import "./SystemsPage.css";

const CREATE_FORM_ID = "system-create-form";

export default function SystemsPage() {
  const { t } = useTranslation("systems");
  const locale: Locale = useLocale();
  const now = useNow(60_000);
  const systemsQuery = useSystems();
  const batchesQuery = useBatches("active");
  const createSystem = useCreateSystem();

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [method, setMethod] = useState<HydroMethod>("kratky");
  const [totalSlots, setTotalSlots] = useState(4);
  const [abIntervalDays, setAbIntervalDays] = useState<number>(
    METHOD_PRESETS.kratky.defaultAbIntervalDays,
  );
  const [errors, setErrors] = useState<SystemFormErrors>({});

  const systems = systemsQuery.data?.systems ?? [];
  const activeBatches = batchesQuery.data?.batches ?? [];
  const slotsUsed = systems.reduce((sum, system) => sum + system.slotsUsed, 0);
  const totalSlotsAll = systems.reduce((sum, system) => sum + system.totalSlots, 0);
  const batchesReady = batchesQuery.isSuccess;
  // Empty state carries the single "create system" CTA; hide the header duplicate.
  const systemsEmpty = systemsQuery.isSuccess && systems.length === 0;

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

  function resetCreateForm() {
    setName("");
    setMethod("kratky");
    setTotalSlots(4);
    setAbIntervalDays(METHOD_PRESETS.kratky.defaultAbIntervalDays);
    setErrors({});
  }

  function openCreate() {
    resetCreateForm();
    setCreateOpen(true);
  }

  function closeCreate() {
    setCreateOpen(false);
  }

  function changeMethod(next: HydroMethod) {
    setMethod(next);
    setAbIntervalDays(METHOD_PRESETS[next].defaultAbIntervalDays);
    setErrors((current) => ({ ...current, method: undefined }));
  }

  function submitCreate() {
    const { input, errors: nextErrors } = validateCreateSystem({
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
    createSystem.mutate(input, {
      onSuccess: () => {
        closeCreate();
        resetCreateForm();
      },
    });
  }

  function previewBatches(systemId: string) {
    return activeBatches
      .filter((batch) => batch.systemId === systemId)
      .map((batch) => ({ id: batch.id, crop: batch.crop, slotsUsed: batch.slotsUsed }));
  }

  /** Next due for a system, formatted like Finora's folder-row meta. */
  function nextDueLabel(nextDueAt: number | null): string {
    if (nextDueAt === null) return t("list.noDue");
    return t("list.nextDue", { relative: formatRelativeDay(nextDueAt, locale, now) });
  }

  const head = (
    <PageHead
      title={t("title")}
      sub={
        systems.length > 0
          ? t("sub", { slots: formatSlotCount(slotsUsed, totalSlotsAll, locale) })
          : undefined
      }
      action={
        systemsEmpty ? undefined : (
          <Button
            variant="primary"
            data-testid="system-create"
            icon={<IconPlus />}
            onClick={openCreate}
          >
            {t("create")}
          </Button>
        )
      }
    />
  );

  const sheet = (
    <Sheet
      open={createOpen}
      onClose={closeCreate}
      title={t("form.createTitle")}
      description={t("form.createDescription")}
      footer={
        <>
          <Button variant="secondary" onClick={closeCreate}>
            {t("form.cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={CREATE_FORM_ID}
            loading={createSystem.isPending}
          >
            {t("form.createSubmit")}
          </Button>
        </>
      }
    >
      <form
        id={CREATE_FORM_ID}
        className="systems-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submitCreate();
        }}
      >
        <Field label={t("form.name")} htmlFor="system-name" error={errors.name ? errorLabel(errors.name) : undefined}>
          <Input
            id="system-name"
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
            id="system-total-slots"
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
            <p className="field-hint">{t("form.slotsHint")}</p>
          )}
        </div>

        <div className="systems-form-control">
          <Stepper
            id="system-ab-interval"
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
  );

  if (systemsQuery.isLoading) {
    return (
      <div className="page page-sistem" data-testid="page-sistem">
        {head}
        <div className="system-loading" aria-busy="true">
          <div className="card">
            <div className="card-body">
              <Skeleton lines={2} />
            </div>
          </div>
          <div className="card">
            <div className="card-body">
              <Skeleton lines={2} />
            </div>
          </div>
        </div>
        {sheet}
      </div>
    );
  }

  if (systemsQuery.isError) {
    return (
      <div className="page page-sistem" data-testid="page-sistem">
        {head}
        <ErrorState
          error={systemsQuery.error}
          title={t("error.title")}
          onRetry={() => {
            void systemsQuery.refetch();
            void batchesQuery.refetch();
          }}
        />
        {sheet}
      </div>
    );
  }

  return (
    <div className="page page-sistem" data-testid="page-sistem">
      {head}

      {systems.length === 0 ? (
        <>
          <div className="card">
            <EmptyState
              title={t("empty.title")}
              description={t("empty.body")}
              action={
                <Button
                  variant="primary"
                  data-testid="system-create"
                  icon={<IconPlus />}
                  onClick={openCreate}
                >
                  {t("empty.cta")}
                </Button>
              }
            />
          </div>
          <ul className="card list list--divided system-methods">
            {METHOD_IDS.map((id) => (
              <li className="row" key={id}>
                <span
                  className={`icon-tile ${systemToneClass(id)}`}
                  aria-hidden="true"
                >
                  <MethodIcon method={id} />
                </span>
                <span className="row-text">
                  <span className="row-title">{METHOD_PRESETS[id].name}</span>
                  <span className="row-sub">
                    {locale === "en"
                      ? METHOD_PRESETS[id].taglineEn
                      : METHOD_PRESETS[id].taglineMs}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          {batchesQuery.isError ? (
            <Note tone="warn">{t("list.slotPreviewError")}</Note>
          ) : null}
          <div className="system-list" data-testid="system-list">
            {systems.map((system) => {
              const percentage = slotPercent(system.slotsUsed, system.totalSlots);
              return (
                <div className="card system-card" data-testid="system-row" key={system.id}>
                  <AppLink to={`/sistem/${system.id}`} className="row-metric system-row">
                    <span className="row-metric-top">
                      <span
                        className={`icon-tile ${systemToneClass(system.method)}`}
                        aria-hidden="true"
                      >
                        <MethodIcon method={system.method} />
                      </span>
                      <span className="row-text">
                        <span className="row-title">{system.name}</span>
                        <span className="row-sub">
                          <MethodChip method={system.method} />
                          <span className="system-row-meta">
                            {nextDueLabel(system.nextDueAt)}
                          </span>
                        </span>
                      </span>
                      <span className="row-figure">
                        <span className="row-value">
                          {formatSlotCount(system.slotsUsed, system.totalSlots, locale)}
                        </span>
                        <Badge tone={system.activeBatchCount > 0 ? "ok" : "neutral"} dot>
                          {system.activeBatchCount > 0
                            ? t("list.activeBatches", { count: system.activeBatchCount })
                            : t("list.noBatches")}
                        </Badge>
                      </span>
                    </span>
                    <span className="system-row-track">
                      <span className="progress" aria-hidden="true">
                        <span
                          className="progress-fill"
                          style={{ "--value": `${percentage}%` } as CSSProperties}
                        />
                      </span>
                      <span className="system-row-pct">{percentage}%</span>
                    </span>
                  </AppLink>
                  <div className="system-row-detail">
                    {batchesReady ? (
                      <SlotGrid
                        totalSlots={system.totalSlots}
                        batches={previewBatches(system.id)}
                        size="sm"
                        label={t("list.slotGridLabel", { name: system.name })}
                        data-testid={`slot-grid-${system.id}`}
                      />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {sheet}
    </div>
  );
}
