import type { Stage } from "@ponica/shared";
import { STAGES, stageIndex } from "@ponica/shared";
import { useLocale, useTranslation } from "@/lib/i18n";
import { formatDate } from "@/lib/format";
import { cx, type TestIdProps } from "../ui/cx";
import { IconCheck } from "../ui/icons";
import "./product.css";

export interface StageStepperProps extends TestIdProps {
  stage: Stage;
  stageChangedAt?: number | null;
  compact?: boolean;
  className?: string;
}

const STAGE_LABEL_KEYS: Record<Stage, string> = {
  germination: "stages.germination",
  seedling: "stages.seedling",
  vegetative: "stages.vegetative",
  ready_to_harvest: "stages.readyToHarvest",
  harvested: "stages.harvested",
};

/**
 * Five labelled stage nodes on a compact progress rail: completed = checked,
 * current = filled dot on the jade accent, future = neutral. Names are always
 * printed (never colour-only); the current node carries `aria-current="step"`.
 */
export function StageStepper({ stage, stageChangedAt, compact = false, className, ...rest }: StageStepperProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const currentIndex = stageIndex(stage);

  return (
    <ol
      className={cx("stage-stepper", compact && "stage-stepper--compact", className)}
      data-testid={rest["data-testid"] ?? "stage-stepper"}
    >
      {STAGES.map((entry, index) => {
        const isCurrent = index === currentIndex;
        const isComplete = index < currentIndex;
        return (
          <li
            key={entry}
            className={cx("stage-step", isCurrent && "is-current", isComplete && "is-complete")}
            aria-current={isCurrent ? "step" : undefined}
          >
            <span className="stage-dot" aria-hidden="true">
              {isComplete ? <IconCheck size={10} /> : null}
            </span>
            <span className="stage-label">{t(STAGE_LABEL_KEYS[entry])}</span>
            {isCurrent && typeof stageChangedAt === "number" ? (
              <span className="stage-date">{formatDate(stageChangedAt, locale)}</span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
