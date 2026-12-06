/** Tanam — batch ledger + crop library. Design-system §8.6, frontend contract §12. */
import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { CreateCropInput, Crop } from "@ponica/shared";
import { createCropSchema, cropName, totalGrowDays } from "@ponica/shared";
import { BatchRow, CropTile } from "@/components/product";
import {
  Button,
  Card,
  CardBody,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Note,
  PageHead,
  Segmented,
  Sheet,
  Skeleton,
  Textarea,
} from "@/components/ui";
import { formatDays } from "@/lib/format";
import {
  useBatches,
  useCreateCrop,
  useCrops,
  useDeleteCrop,
  useUpdateCrop,
} from "@/lib/hooks";
import { useLocale } from "@/lib/i18n";
import { navigateTo } from "@/router";
import "./tanam.css";

type TanamView = "batches" | "crops";
type BatchFilter = "active" | "ready" | "completed";

const BATCH_FILTERS: BatchFilter[] = ["active", "ready", "completed"];

interface CropFormState {
  nameMs: string;
  nameEn: string;
  germinationDays: string;
  seedlingDays: string;
  vegetativeDays: string;
  abIntervalDays: string;
  notesMs: string;
  notesEn: string;
}

const CROP_ERROR_KEYS = [
  "nameMs",
  "nameEn",
  "germinationDays",
  "seedlingDays",
  "vegetativeDays",
  "abIntervalDays",
  "notesMs",
  "notesEn",
] as const;

type CropField = (typeof CROP_ERROR_KEYS)[number];

const CROP_FIELD_IDS: Record<CropField, string> = {
  nameMs: "crop-name-ms",
  nameEn: "crop-name-en",
  germinationDays: "crop-germination-days",
  seedlingDays: "crop-seedling-days",
  vegetativeDays: "crop-vegetative-days",
  abIntervalDays: "crop-ab-days",
  notesMs: "crop-notes-ms",
  notesEn: "crop-notes-en",
};

function emptyCropForm(): CropFormState {
  return {
    nameMs: "",
    nameEn: "",
    germinationDays: "3",
    seedlingDays: "7",
    vegetativeDays: "21",
    abIntervalDays: "7",
    notesMs: "",
    notesEn: "",
  };
}

function cropFormFrom(crop: Crop): CropFormState {
  return {
    nameMs: crop.nameMs,
    nameEn: crop.nameEn,
    germinationDays: String(crop.germinationDays),
    seedlingDays: String(crop.seedlingDays),
    vegetativeDays: String(crop.vegetativeDays),
    abIntervalDays: String(crop.abIntervalDays),
    notesMs: crop.notesMs ?? "",
    notesEn: crop.notesEn ?? "",
  };
}

/** Parse a numeric text field; NaN fails the shared schema and is reported inline. */
function parseCount(value: string): number {
  const trimmed = value.trim();
  if (trimmed === "") return Number.NaN;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function isCropField(value: unknown): value is CropField {
  return typeof value === "string" && (CROP_ERROR_KEYS as readonly string[]).includes(value);
}

function firstErrorField(errors: Partial<Record<CropField, string>>): CropField | null {
  return CROP_ERROR_KEYS.find((field) => Boolean(errors[field])) ?? null;
}

/** Duck-typed ApiError code: the screens only need the stable error code. */
function apiErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return null;
}

export default function TanamPage() {
  const { t } = useTranslation("tanam");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();

  const [view, setView] = useState<TanamView>("batches");
  const [filter, setFilter] = useState<BatchFilter>("active");

  const batchesQuery = useBatches(filter);
  const cropsQuery = useCrops();
  const createCrop = useCreateCrop({ suppressErrorToast: true });
  const updateCrop = useUpdateCrop({ suppressErrorToast: true });
  const deleteCrop = useDeleteCrop({ suppressErrorToast: true });

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Crop | null>(null);
  const [form, setForm] = useState<CropFormState>(emptyCropForm);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CropField, string>>>({});
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBlocked, setDeleteBlocked] = useState(false);

  const crops = cropsQuery.data?.crops;
  const presets = useMemo(() => crops?.filter((crop) => crop.isPreset) ?? [], [crops]);
  const customCrops = useMemo(() => crops?.filter((crop) => !crop.isPreset) ?? [], [crops]);

  const days = useMemo(() => {
    const safe = (value: number) => (Number.isFinite(value) && value >= 0 ? value : 0);
    const germinationDays = parseCount(form.germinationDays);
    const seedlingDays = parseCount(form.seedlingDays);
    const vegetativeDays = parseCount(form.vegetativeDays);
    return {
      total: totalGrowDays({
        germinationDays: safe(germinationDays),
        seedlingDays: safe(seedlingDays),
        vegetativeDays: safe(vegetativeDays),
      }),
    };
  }, [form.germinationDays, form.seedlingDays, form.vegetativeDays]);
  const totalTooLong = days.total > 365;

  const saving = createCrop.isPending || updateCrop.isPending;
  const saveError = createCrop.isError || updateCrop.isError;

  function resetMutations() {
    createCrop.reset();
    updateCrop.reset();
    deleteCrop.reset();
  }

  function openCreate() {
    resetMutations();
    setEditing(null);
    setForm(emptyCropForm());
    setFieldErrors({});
    setDeleteOpen(false);
    setDeleteBlocked(false);
    setSheetOpen(true);
  }

  function openEdit(crop: Crop) {
    resetMutations();
    setEditing(crop);
    setForm(cropFormFrom(crop));
    setFieldErrors({});
    setDeleteOpen(false);
    setDeleteBlocked(false);
    setSheetOpen(true);
  }

  function closeSheet() {
    setSheetOpen(false);
    setEditing(null);
    setDeleteOpen(false);
    setDeleteBlocked(false);
    setFieldErrors({});
  }

  useEffect(() => {
    if (createCrop.isSuccess || updateCrop.isSuccess || deleteCrop.isSuccess) {
      setSheetOpen(false);
      setEditing(null);
      setDeleteOpen(false);
      setDeleteBlocked(false);
    }
  }, [createCrop.isSuccess, updateCrop.isSuccess, deleteCrop.isSuccess]);

  useEffect(() => {
    setDeleteBlocked(deleteCrop.isError && apiErrorCode(deleteCrop.error) === "INVALID_INPUT");
  }, [deleteCrop.isError, deleteCrop.error]);

  function updateForm(patch: Partial<CropFormState>) {
    setForm((previous) => ({ ...previous, ...patch }));
  }

  function clearFieldError(field: CropField) {
    setFieldErrors((previous) => {
      if (!(field in previous)) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function buildPayload(): {
    payload: CreateCropInput | null;
    errors: Partial<Record<CropField, string>>;
  } {
    const result = createCropSchema.safeParse({
      nameMs: form.nameMs.trim(),
      nameEn: form.nameEn.trim(),
      germinationDays: parseCount(form.germinationDays),
      seedlingDays: parseCount(form.seedlingDays),
      vegetativeDays: parseCount(form.vegetativeDays),
      abIntervalDays: parseCount(form.abIntervalDays),
      notesMs: form.notesMs.trim() === "" ? null : form.notesMs.trim(),
      notesEn: form.notesEn.trim() === "" ? null : form.notesEn.trim(),
    });
    if (result.success) return { payload: result.data, errors: {} };

    const errors: Partial<Record<CropField, string>> = {};
    for (const issue of result.error.issues) {
      const field = issue.path[0];
      if (!isCropField(field)) continue;
      errors[field] = issue.message.startsWith("Total grow days")
        ? t("form.errors.total")
        : t(`form.errors.${field}`);
    }
    if (firstErrorField(errors) === null) errors.nameMs = t("form.errors.invalid");
    return { payload: null, errors };
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { payload, errors } = buildPayload();
    if (!payload) {
      setFieldErrors(errors);
      const first = firstErrorField(errors);
      if (first) document.getElementById(CROP_FIELD_IDS[first])?.focus();
      return;
    }
    setFieldErrors({});
    if (editing) updateCrop.mutate({ id: editing.id, ...payload });
    else createCrop.mutate(payload);
  }

  function renderBatches() {
    return (
      <Card className="page-tanam__panel">
        <CardBody className="page-tanam__panel-stack">
          <div className="page-tanam__panel-head">
            <h2 className="page-tanam__panel-title">{t("batches.title")}</h2>
            <Button variant="secondary" onClick={() => navigateTo("/tanam/baharu")}>
              {t("batches.add")}
            </Button>
          </div>

          <div
            className="page-tanam__filter"
            role="group"
            aria-label={t("batches.filterLabel")}
            data-testid="batch-filter"
          >
            {BATCH_FILTERS.map((option) => (
              <Chip
                key={option}
                selected={filter === option}
                aria-pressed={filter === option}
                onClick={() => setFilter(option)}
              >
                {t(`batches.filter.${option}`)}
              </Chip>
            ))}
          </div>

          <div className="page-tanam__panel-body">
            {batchesQuery.isPending ? (
              <Skeleton lines={3} />
            ) : batchesQuery.isError ? (
              <ErrorState
                error={batchesQuery.error}
                onRetry={() => void batchesQuery.refetch()}
                title={t("batches.error")}
              />
            ) : batchesQuery.data.batches.length === 0 ? (
              <EmptyState
                title={t(`batches.empty.${filter}.title`)}
                description={t(`batches.empty.${filter}.body`)}
                action={
                  <Button variant="primary" onClick={() => navigateTo("/tanam/baharu")}>
                    {t("batches.add")}
                  </Button>
                }
              />
            ) : (
              <div className="page-tanam__batch-list">
                {batchesQuery.data.batches.map((batch) => (
                  <BatchRow key={batch.id} batch={batch} showSystem />
                ))}
              </div>
            )}
          </div>
        </CardBody>
      </Card>
    );
  }

  function renderCrops() {
    return (
      <Card className="page-tanam__panel">
        <CardBody className="page-tanam__panel-stack">
          <div className="page-tanam__panel-head">
            <div>
              <h2 className="page-tanam__panel-title">{t("crops.title")}</h2>
              {crops ? (
                <p className="page-tanam__meta">
                  {t("crops.meta", { presets: presets.length, custom: customCrops.length })}
                </p>
              ) : null}
            </div>
            <Button variant="primary" onClick={openCreate} data-testid="crop-create">
              {t("crops.create")}
            </Button>
          </div>

          {customCrops.length > 0 ? <p className="page-tanam__hint">{t("crops.editHint")}</p> : null}

          <div className="page-tanam__panel-body">
            <ul className="page-tanam__crop-grid" data-testid="crop-list">
              {cropsQuery.isError ? (
                <li className="page-tanam__crop-empty">
                  <ErrorState
                    error={cropsQuery.error}
                    onRetry={() => void cropsQuery.refetch()}
                    title={t("crops.error")}
                  />
                </li>
              ) : !crops ? (
                <li className="page-tanam__crop-empty">
                  <Skeleton lines={3} />
                </li>
              ) : crops.length === 0 ? (
                <li className="page-tanam__crop-empty">
                  <EmptyState
                    title={t("crops.empty.title")}
                    description={t("crops.empty.body")}
                    action={
                      <Button variant="primary" onClick={openCreate}>
                        {t("crops.create")}
                      </Button>
                    }
                  />
                </li>
              ) : (
                <>
                  {presets.map((crop) => (
                    <li key={crop.id} className="page-tanam__crop-cell">
                      <CropTile crop={crop} meta />
                    </li>
                  ))}
                  {customCrops.map((crop) => (
                    <li key={crop.id} className="page-tanam__crop-cell">
                      <CropTile crop={crop} meta onSelect={openEdit} />
                    </li>
                  ))}
                </>
              )}
            </ul>
          </div>
        </CardBody>
      </Card>
    );
  }

  return (
    <div className="page page-tanam" data-testid="page-tanam">
      <PageHead title={t("title")} sub={t("sub")} />

      <div className="page-tanam__views">
          <Segmented<TanamView>
            name="tanam-view"
            label={t("views.label")}
            value={view}
            options={[
              { value: "batches", label: t("views.batches") },
              { value: "crops", label: t("views.crops") },
            ]}
            onChange={setView}
            data-testid="tanam-view"
          />
      </div>

      {view === "batches" ? (
          <>
            {renderBatches()}
            {renderCrops()}
          </>
      ) : (
          <>
            {renderCrops()}
            {renderBatches()}
          </>
      )}

      <Sheet
          open={sheetOpen}
          onClose={closeSheet}
          title={editing ? t("form.editTitle") : t("form.createTitle")}
          description={t("form.description")}
          footer={
            <div className="page-tanam__sheet-actions">
              <Button
                type="submit"
                form="crop-form"
                variant="primary"
                block
                loading={saving}
                data-testid="crop-save"
              >
                {tCommon("actions.save")}
              </Button>
              <Button type="button" variant="secondary" block onClick={closeSheet} disabled={saving}>
                {tCommon("actions.cancel")}
              </Button>
            </div>
          }
      >
          <form
            id="crop-form"
            data-testid="crop-form"
            className="page-tanam__form"
            onSubmit={handleSubmit}
            noValidate
          >
            {saveError ? <Note tone="danger">{t("form.saveError")}</Note> : null}

            <fieldset className="page-tanam__fieldset">
              <legend className="page-tanam__legend">{t("form.namesTitle")}</legend>
              <Field label={t("form.nameMs")} htmlFor="crop-name-ms" error={fieldErrors.nameMs}>
                <Input
                  id="crop-name-ms"
                  value={form.nameMs}
                  onChange={(event) => {
                    updateForm({ nameMs: event.target.value });
                    clearFieldError("nameMs");
                  }}
                  placeholder={t("form.nameMsPlaceholder")}
                  autoComplete="off"
                  disabled={saving}
                />
              </Field>
              <Field label={t("form.nameEn")} htmlFor="crop-name-en" error={fieldErrors.nameEn}>
                <Input
                  id="crop-name-en"
                  value={form.nameEn}
                  onChange={(event) => {
                    updateForm({ nameEn: event.target.value });
                    clearFieldError("nameEn");
                  }}
                  placeholder={t("form.nameEnPlaceholder")}
                  autoComplete="off"
                  disabled={saving}
                />
              </Field>
            </fieldset>

            <fieldset className="page-tanam__fieldset">
              <legend className="page-tanam__legend">{t("form.daysTitle")}</legend>
              <div className="page-tanam__day-grid">
                <Field
                  label={t("form.germinationDays")}
                  htmlFor="crop-germination-days"
                  hint={t("form.germinationHint")}
                  error={fieldErrors.germinationDays}
                >
                  <Input
                    id="crop-germination-days"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={60}
                    step={1}
                    value={form.germinationDays}
                    onChange={(event) => {
                      updateForm({ germinationDays: event.target.value });
                      clearFieldError("germinationDays");
                    }}
                    disabled={saving}
                  />
                </Field>
                <Field
                  label={t("form.seedlingDays")}
                  htmlFor="crop-seedling-days"
                  hint={t("form.seedlingHint")}
                  error={fieldErrors.seedlingDays}
                >
                  <Input
                    id="crop-seedling-days"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={120}
                    step={1}
                    value={form.seedlingDays}
                    onChange={(event) => {
                      updateForm({ seedlingDays: event.target.value });
                      clearFieldError("seedlingDays");
                    }}
                    disabled={saving}
                  />
                </Field>
                <Field
                  label={t("form.vegetativeDays")}
                  htmlFor="crop-vegetative-days"
                  hint={t("form.vegetativeHint")}
                  error={fieldErrors.vegetativeDays}
                >
                  <Input
                    id="crop-vegetative-days"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={365}
                    step={1}
                    value={form.vegetativeDays}
                    onChange={(event) => {
                      updateForm({ vegetativeDays: event.target.value });
                      clearFieldError("vegetativeDays");
                    }}
                    aria-invalid={totalTooLong ? true : undefined}
                    disabled={saving}
                  />
                </Field>
              </div>
              <p className="page-tanam__total">
                {t("form.total", { days: formatDays(days.total, locale) })}
              </p>
              {totalTooLong && !fieldErrors.vegetativeDays ? (
                <p className="page-tanam__total-error" role="alert">
                  {t("form.errors.total")}
                </p>
              ) : null}
            </fieldset>

            <Field
              label={t("form.abIntervalDays")}
              htmlFor="crop-ab-days"
              hint={t("form.abIntervalHint")}
              error={fieldErrors.abIntervalDays}
            >
              <Input
                id="crop-ab-days"
                type="number"
                inputMode="numeric"
                min={1}
                max={60}
                step={1}
                value={form.abIntervalDays}
                onChange={(event) => {
                  updateForm({ abIntervalDays: event.target.value });
                  clearFieldError("abIntervalDays");
                }}
                disabled={saving}
              />
            </Field>

            <fieldset className="page-tanam__fieldset">
              <legend className="page-tanam__legend">{t("form.notesTitle")}</legend>
              <Field
                label={t("form.notesMs")}
                htmlFor="crop-notes-ms"
                hint={t("form.notesHint")}
                error={fieldErrors.notesMs}
              >
                <Textarea
                  id="crop-notes-ms"
                  rows={3}
                  value={form.notesMs}
                  onChange={(event) => {
                    updateForm({ notesMs: event.target.value });
                    clearFieldError("notesMs");
                  }}
                  placeholder={t("form.notesPlaceholder")}
                  disabled={saving}
                />
              </Field>
              <Field label={t("form.notesEn")} htmlFor="crop-notes-en" error={fieldErrors.notesEn}>
                <Textarea
                  id="crop-notes-en"
                  rows={3}
                  value={form.notesEn}
                  onChange={(event) => {
                    updateForm({ notesEn: event.target.value });
                    clearFieldError("notesEn");
                  }}
                  placeholder={t("form.notesPlaceholder")}
                  disabled={saving}
                />
              </Field>
            </fieldset>

            {editing ? (
              <div className="page-tanam__danger-zone">
                {deleteOpen ? (
                  <Note tone="danger" title={t("form.deleteTitle", { name: cropName(editing, locale) })}>
                    <p className="page-tanam__danger-text">{t("form.deleteBody")}</p>
                    {deleteBlocked ? (
                      <p className="page-tanam__total-error" role="alert">
                        {t("form.deleteBlocked")}
                      </p>
                    ) : deleteCrop.isError ? (
                      <p className="page-tanam__total-error" role="alert">
                        {t("form.deleteError")}
                      </p>
                    ) : null}
                    <div className="page-tanam__delete-actions">
                      <Button
                        type="button"
                        variant="danger"
                        loading={deleteCrop.isPending}
                        onClick={() => deleteCrop.mutate({ id: editing.id })}
                      >
                        {tCommon("actions.delete")}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setDeleteOpen(false);
                          setDeleteBlocked(false);
                        }}
                        disabled={deleteCrop.isPending}
                      >
                        {tCommon("actions.cancel")}
                      </Button>
                    </div>
                  </Note>
                ) : (
                  <Button
                    type="button"
                    variant="danger"
                    onClick={() => setDeleteOpen(true)}
                    disabled={saving}
                  >
                    {t("form.delete")}
                  </Button>
                )}
              </div>
            ) : null}
          </form>
      </Sheet>
    </div>
  );
}
