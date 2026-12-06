import { useEffect, useMemo, useState } from "react";
import { useSearch } from "@tanstack/react-router";
import type { Crop } from "@ponica/shared";
import {
  addMytDays,
  computeBatchDates,
  createBatchSchema,
  cropName,
  mytDateKey,
  totalGrowDays,
} from "@ponica/shared";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  formatDate,
  formatRelativeDay,
  formatSlotCount,
  navigateTo,
  useCreateBatch,
  useCrops,
  useNow,
  useSystems,
} from "./shell";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CropTile,
  DateField,
  EmptyState,
  ErrorState,
  Field,
  Input,
  MethodChip,
  Note,
  PageHead,
  Progress,
  Section,
  Select,
  Skeleton,
  Stat,
} from "./ui";
import { dateKeyToMytTimestamp, useLocale } from "./labels";
import "./add-batch.css";

type WizardStep = 1 | 2 | 3;

const STEP_TITLE_KEYS: Record<WizardStep, string> = {
  1: "add.steps.system",
  2: "add.steps.crop",
  3: "add.steps.date",
};

/**
 * Tambah batch (§8.4): three steps in one page — Sistem & slot → Tanaman → Tarikh.
 * Slot capacity is validated inline; the review shows the computed harvest AND the next
 * germination date from `computeBatchDates` before anything is saved.
 */
export default function AddBatchPage() {
  const { t } = useTranslation("batch");
  const { t: tc } = useTranslation("common");
  const locale = useLocale();
  const now = useNow();
  const search = useSearch({ strict: false }) as { systemId?: unknown };

  const systemsQuery = useSystems();
  const cropsQuery = useCrops();
  const createBatch = useCreateBatch();

  const [step, setStep] = useState<WizardStep>(1);
  const [systemId, setSystemId] = useState("");
  const [slotsUsed, setSlotsUsed] = useState(1);
  const [cropId, setCropId] = useState("");
  const [nextCropId, setNextCropId] = useState<string | null>(null);
  const [dateKey, setDateKey] = useState(() => mytDateKey(Date.now()));
  const [stepError, setStepError] = useState<string | null>(null);

  const systems = useMemo(() => systemsQuery.data?.systems ?? [], [systemsQuery.data]);
  const crops = useMemo(() => cropsQuery.data?.crops ?? [], [cropsQuery.data]);

  const selectedSystem = systems.find((system) => system.id === systemId) ?? null;
  const selectedCrop = crops.find((crop) => crop.id === cropId) ?? null;
  const nextCrop = nextCropId === null ? null : crops.find((crop) => crop.id === nextCropId) ?? null;
  const freeSlots = selectedSystem === null ? 0 : Math.max(0, selectedSystem.totalSlots - selectedSystem.slotsUsed);

  const todayKey = mytDateKey(now);
  const minKey = mytDateKey(addMytDays(now, -365));

  useEffect(() => {
    if (systemId !== "" || systems.length === 0) return;
    const presetId = typeof search.systemId === "string" ? search.systemId : null;
    const preset = presetId === null ? undefined : systems.find((system) => system.id === presetId);
    const fallback = preset ?? systems[0];
    if (fallback) setSystemId(fallback.id);
  }, [search.systemId, systemId, systems]);

  const startedAt = dateKeyToMytTimestamp(dateKey);

  const review = useMemo(() => {
    if (selectedCrop === null || !Number.isFinite(startedAt)) return null;
    return computeBatchDates({
      startedAt,
      crop: selectedCrop,
      nextCrop,
      abIntervalDays: selectedSystem?.defaultAbIntervalDays ?? selectedCrop.abIntervalDays,
    });
  }, [selectedCrop, startedAt, nextCrop, selectedSystem]);

  const errorText = (() => {
    if (!createBatch.error) return null;
    const code = createBatch.error instanceof ApiError ? createBatch.error.code : null;
    if (code === "SLOTS_EXCEEDED") return t("error.slotsExceeded");
    if (code === "INVALID_INPUT") return t("error.invalid");
    return tc("errors.generic");
  })();

  function chooseSystem(id: string) {
    setSystemId(id);
    setStepError(null);
    setSlotsUsed(1);
  }

  function chooseCrop(crop: Crop) {
    setCropId(crop.id);
    setNextCropId(crop.id);
    setStepError(null);
  }

  async function goNext() {
    if (step === 1) {
      let list = systems;
      if (list.length === 0) {
        const result = await systemsQuery.refetch().catch(() => null);
        list = result?.data?.systems ?? [];
      }
      const chosen = list.find((system) => system.id === systemId) ?? list[0] ?? null;
      if (chosen === null) {
        setStepError(t("add.system.noSystemsBody"));
        return;
      }
      const free = Math.max(0, chosen.totalSlots - chosen.slotsUsed);
      if (chosen.id !== systemId) setSystemId(chosen.id);
      if (free < 1) {
        setStepError(t("add.system.full"));
        return;
      }
      const nextSlots = Math.min(Math.max(1, slotsUsed), free);
      if (nextSlots !== slotsUsed) setSlotsUsed(nextSlots);
      if (!Number.isInteger(slotsUsed) || slotsUsed < 1 || slotsUsed > free) {
        setStepError(t("add.system.slotsInvalid"));
        return;
      }
      setStepError(null);
      setStep(2);
      return;
    }
    if (step === 2) {
      if (selectedCrop === null) {
        setStepError(t("add.crop.cropRequired"));
        return;
      }
      setStepError(null);
      setStep(3);
    }
  }

  function goBack() {
    setStepError(null);
    if (step === 1) {
      navigateTo("/tanam");
      return;
    }
    setStep(step === 3 ? 2 : 1);
  }

  function submit() {
    if (selectedSystem === null) {
      setStep(1);
      setStepError(t("add.system.systemRequired"));
      return;
    }
    if (selectedCrop === null) {
      setStep(2);
      setStepError(t("add.crop.cropRequired"));
      return;
    }
    if (!Number.isFinite(startedAt) || dateKey > todayKey || dateKey < minKey) {
      setStep(3);
      setStepError(t("add.date.invalid"));
      return;
    }
    if (freeSlots < 1 || slotsUsed > freeSlots) {
      setStep(1);
      setStepError(t("add.system.slotsInvalid"));
      return;
    }

    const input = {
      systemId: selectedSystem.id,
      cropId: selectedCrop.id,
      nextCropId,
      slotsUsed,
      ...(Number.isFinite(startedAt) ? { startedAt } : {}),
    };
    const parsed = createBatchSchema.safeParse(input);
    if (!parsed.success) {
      setStepError(tc("errors.invalid"));
      return;
    }
    setStepError(null);
    createBatch.mutate(parsed.data, {
      onSuccess: (data) => navigateTo(`/batch/${data.batch.id}`),
    });
  }

  const cropNotes = selectedCrop === null ? null : locale === "en" ? selectedCrop.notesEn : selectedCrop.notesMs;

  return (
    <div className="page page-add-batch" data-testid="page-add-batch">
      <PageHead title={t("add.title")} sub={t("add.subtitle")} />

      <div className="wb-add-progress">
        <Progress value={step} max={3} label={t("add.stepOf", { current: step, total: 3 })} />
        <ol className="wb-add-steps">
          {([1, 2, 3] as const).map((item) => (
            <li
              key={item}
              className={`wb-add-step${item === step ? " is-current" : item < step ? " is-done" : ""}`}
              aria-current={item === step ? "step" : undefined}
            >
              <span className="wb-add-step-index" aria-hidden="true">
                {item}
              </span>
              <span>{t(STEP_TITLE_KEYS[item])}</span>
            </li>
          ))}
        </ol>
      </div>

      {step === 1 ? (
        <div className="wb-add-panel" data-testid="add-step-1">
          <Section title={t("add.system.title")}>
            <p className="wb-section-intro">{t("add.system.description")}</p>
            {systemsQuery.isLoading ? (
              <Skeleton lines={4} />
            ) : systemsQuery.isError ? (
              <ErrorState
                error={systemsQuery.error}
                onRetry={() => {
                  void systemsQuery.refetch();
                }}
              />
            ) : systems.length === 0 ? (
              <EmptyState
                title={t("add.system.noSystemsTitle")}
                description={t("add.system.noSystemsBody")}
                action={
                  <Button variant="primary" onClick={() => navigateTo("/sistem")}>
                    {t("add.system.noSystemsAction")}
                  </Button>
                }
              />
            ) : (
              <Card>
                <CardBody>
                <div className="wb-add-form">
                  <Field label={t("add.system.label")} htmlFor="add-system">
                    <Select id="add-system" value={systemId} onChange={(event) => chooseSystem(event.target.value)}>
                      <option value="">{t("add.system.placeholder")}</option>
                      {systems.map((system) => (
                        <option key={system.id} value={system.id}>
                          {system.name}
                        </option>
                      ))}
                    </Select>
                  </Field>

                  {selectedSystem !== null ? (
                    <div className="wb-add-system-summary">
                      <MethodChip method={selectedSystem.method} />
                      <span className="wb-add-system-free">
                        {t("add.system.freeSlots", {
                          free: freeSlots,
                          total: selectedSystem.totalSlots,
                        })}
                      </span>
                    </div>
                  ) : null}

                  {selectedSystem !== null && freeSlots === 0 ? <Note tone="danger">{t("add.system.full")}</Note> : null}

                  {selectedSystem !== null && freeSlots > 0 ? (
                    <Field label={t("add.system.slotsLabel")} htmlFor="add-slots">
                      <Input
                        id="add-slots"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={freeSlots}
                        value={slotsUsed}
                        onChange={(event) => {
                          const parsed = Number.parseInt(event.target.value, 10);
                          setSlotsUsed(Number.isFinite(parsed) ? parsed : 1);
                          setStepError(null);
                        }}
                        onBlur={() => {
                          if (slotsUsed < 1) setSlotsUsed(1);
                          else if (slotsUsed > freeSlots) setSlotsUsed(freeSlots);
                        }}
                      />
                    </Field>
                  ) : null}
                </div>
              </CardBody>
              </Card>
            )}
          </Section>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="wb-add-panel" data-testid="add-step-2">
          <Section title={t("add.crop.title")}>
            <p className="wb-section-intro">{t("add.crop.description")}</p>
            {cropsQuery.isLoading ? (
              <Skeleton lines={5} />
            ) : cropsQuery.isError ? (
              <ErrorState
                error={cropsQuery.error}
                onRetry={() => {
                  void cropsQuery.refetch();
                }}
              />
            ) : crops.length === 0 ? (
              <EmptyState
                title={t("add.crop.emptyTitle")}
                description={t("add.crop.emptyBody")}
                action={
                  <Button variant="primary" onClick={() => navigateTo("/tanam")}>
                    {t("add.crop.emptyAction")}
                  </Button>
                }
              />
            ) : (
              <Card>
                <CardBody>
                <div className="wb-add-form">
                  <div data-testid="crop-list">
                    <div className="wb-add-crops" data-testid="add-plant">
                      {crops.map((crop) => (
                        <CropTile
                          key={crop.id}
                          crop={crop}
                          selected={crop.id === cropId}
                          onSelect={chooseCrop}
                          meta
                        />
                      ))}
                    </div>
                  </div>

                  {selectedCrop !== null ? (
                    <div className="wb-add-crop-details">
                      <p className="wb-add-crop-name">{cropName(selectedCrop, locale)}</p>
                      <div className="wb-add-crop-facts">
                        <Badge tone="neutral">{t("add.crop.days", { n: totalGrowDays(selectedCrop) })}</Badge>
                        <Badge tone="neutral">
                          {t("add.crop.abInterval", { n: selectedCrop.abIntervalDays })}
                        </Badge>
                      </div>
                      {cropNotes ? <p className="wb-add-crop-note">{cropNotes}</p> : null}
                    </div>
                  ) : null}

                  <Field
                    label={t("add.crop.nextCropLabel")}
                    htmlFor="add-next-crop"
                    hint={t("add.crop.nextCropHint")}
                  >
                    <Select
                      id="add-next-crop"
                      value={nextCropId ?? ""}
                      disabled={selectedCrop === null}
                      onChange={(event) => setNextCropId(event.target.value === "" ? null : event.target.value)}
                    >
                      <option value="">{t("add.crop.nextCropNone")}</option>
                      {crops.map((crop) => (
                        <option key={crop.id} value={crop.id}>
                          {cropName(crop, locale)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              </CardBody>
              </Card>
            )}
          </Section>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="wb-add-panel" data-testid="add-step-3">
          <Section title={t("add.date.title")}>
            <p className="wb-section-intro">{t("add.date.description")}</p>
            <Card>
                <CardBody>
              <div className="wb-add-form">
                <div>
                  <DateField
                    id="add-date"
                    label={t("add.date.label")}
                    value={dateKey}
                    min={minKey}
                    max={todayKey}
                    onChange={setDateKey}
                    data-testid="add-date"
                  />
                  <p className="wb-add-hint">{t("add.date.rangeHint")}</p>
                </div>

                {dateKey < todayKey ? <Note tone="info">{t("add.date.pastNote")}</Note> : null}

                {selectedSystem !== null && selectedCrop !== null ? (
                  <dl className="wb-add-review-summary">
                    <div className="wb-add-review-row">
                      <dt>{t("add.date.systemLine")}</dt>
                      <dd>{selectedSystem.name}</dd>
                    </div>
                    <div className="wb-add-review-row">
                      <dt>{t("add.date.cropLine")}</dt>
                      <dd>{cropName(selectedCrop, locale)}</dd>
                    </div>
                    <div className="wb-add-review-row">
                      <dt>{t("add.date.slotsLine")}</dt>
                      <dd>{formatSlotCount(slotsUsed, selectedSystem.totalSlots, locale)}</dd>
                    </div>
                  </dl>
                ) : null}

                {review !== null ? (
                  <div className="wb-add-review">
                    <p className="wb-add-review-title">{t("add.date.reviewTitle")}</p>
                    <div className="wb-add-review-grid">
                      <Stat
                        label={t("add.date.startedLine")}
                        value={formatDate(review.startedAt, locale)}
                      />
                      <Stat
                        label={t("add.date.transplantLine")}
                        value={formatDate(review.stageDates.seedlingAt, locale)}
                      />
                      <Stat
                        label={t("add.date.harvestLine")}
                        value={formatDate(review.expectedHarvestAt, locale)}
                        hint={formatRelativeDay(review.expectedHarvestAt, locale, now)}
                      />
                      <Stat
                        label={t("add.date.nextGerminateLine")}
                        value={
                          review.nextGerminateAt === null
                            ? t("dates.notPlanned")
                            : formatDate(review.nextGerminateAt, locale)
                        }
                        hint={
                          review.nextGerminateAt === null
                            ? t("add.date.nextGerminateNone")
                            : formatRelativeDay(review.nextGerminateAt, locale, now)
                        }
                      />
                    </div>
                    <p className="wb-add-review-hint">{t("add.date.reviewDescription")}</p>
                  </div>
                ) : null}
              </div>
            </CardBody>
              </Card>
          </Section>
        </div>
      ) : null}

      {stepError !== null ? <Note tone="danger">{stepError}</Note> : null}
      {step === 3 && errorText !== null ? <Note tone="danger">{errorText}</Note> : null}

      <div className="wb-add-nav">
        <Button variant="ghost" onClick={goBack} data-testid="add-back">
          {step === 1 ? tc("actions.cancel") : t("add.back")}
        </Button>
        {step < 3 ? (
          <Button
            variant="primary"
            onClick={() => {
              void goNext();
            }}
            data-testid="add-next"
          >
            {t("add.next")}
          </Button>
        ) : (
          <Button variant="primary" loading={createBatch.isPending} onClick={submit} data-testid="add-submit">
            {t("add.submit")}
          </Button>
        )}
      </div>
    </div>
  );
}
