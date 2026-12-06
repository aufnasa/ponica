import { useState } from "react";
import type { AiScanResult, Stage } from "@ponica/shared";
import { nextStage } from "@ponica/shared";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card, CardBody, Note, PhotoViewer } from "./ui";
import { HealthBadge } from "./HealthBadge";
import { stageLabelKey } from "./labels";
import "./batches-shared.css";

interface ScanResultCardProps {
  result: AiScanResult;
  photoUrl: string | null;
  currentStage: Stage;
  suggestedStage: Stage | null;
  onUpdateStage(stage: Stage): void;
  stageUpdatePending?: boolean;
  stageUpdated?: boolean;
}

/**
 * Non-destructive AI result card. Never auto-advances the stage: the "Kemas kini peringkat"
 * chip only offers the batch's actual next stage, and only when the AI estimate matches it.
 */
export function ScanResultCard({
  result,
  photoUrl,
  currentStage,
  suggestedStage,
  onUpdateStage,
  stageUpdatePending = false,
  stageUpdated = false,
}: ScanResultCardProps) {
  const { t } = useTranslation("scan");
  const { t: tc } = useTranslation("common");
  const estimatedStage = tc(stageLabelKey(result.estimated_stage));
  const [photoOpen, setPhotoOpen] = useState(false);
  const canApply = suggestedStage !== null && nextStage(currentStage) === suggestedStage;
  const showStageDiff = suggestedStage !== null && suggestedStage !== currentStage;

  return (
    <Card className="wb-scan-result" data-testid="scan-result">
      <CardBody>
        <div className="scan-result">
          {photoUrl ? (
            <>
              <button
                type="button"
                className="wb-scan-photo-btn"
                onClick={() => setPhotoOpen(true)}
                aria-label={t("result.photoAlt")}
              >
                <img
                  className="scan-result-photo"
                  src={photoUrl}
                  alt={t("result.photoAlt")}
                  loading="lazy"
                  decoding="async"
                />
              </button>
              <PhotoViewer
                open={photoOpen}
                src={photoUrl}
                label={t("result.photoAlt")}
                onClose={() => setPhotoOpen(false)}
              />
            </>
          ) : null}

          <div className="wb-scan-result-head">
            <HealthBadge status={result.health_status} />
            <p className="wb-scan-result-label">{t("result.summaryTitle")}</p>
            <p className="wb-scan-result-summary">{result.summary}</p>
          </div>

          <section className="wb-scan-result-block" aria-label={t("result.issuesTitle")}>
            <p className="wb-scan-result-label">{t("result.issuesTitle")}</p>
            {result.issues_detected.length > 0 ? (
              <ul className="scan-result-list">
                {result.issues_detected.map((issue, index) => (
                  <li key={`${index}-${issue}`}>{issue}</li>
                ))}
              </ul>
            ) : (
              <p className="wb-scan-result-empty">{t("result.noIssues")}</p>
            )}
          </section>

          <section className="wb-scan-result-block" aria-label={t("result.actionTitle")}>
            <p className="wb-scan-result-label">{t("result.actionTitle")}</p>
            <p className="wb-scan-result-action">{result.recommended_action}</p>
          </section>

          <div className="wb-scan-result-stage">
            <span className="wb-scan-result-label">{t("result.estimatedStage")}</span>
            <Badge tone="neutral">{estimatedStage}</Badge>
          </div>

          {stageUpdated ? <Note tone="leaf">{t("result.stageUpdated")}</Note> : null}

          {showStageDiff && !stageUpdated ? (
            canApply ? (
              <div className="wb-scan-stage-update">
                  <p className="wb-scan-stage-update-copy">{t("result.stageDiff")}</p>
                  <div>
                    <Button
                      variant="secondary"
                      loading={stageUpdatePending}
                      data-testid="scan-update-stage"
                      onClick={() => {
                        if (suggestedStage !== null) onUpdateStage(suggestedStage);
                      }}
                    >
                      {t("result.updateStage", { stage: tc(stageLabelKey(suggestedStage)) })}
                    </Button>
                  </div>
              </div>
            ) : (
              <Note tone="info">{t("result.stageNotNext")}</Note>
            )
          ) : null}

          <p className="scan-result-foot">{t("result.footnote")}</p>
        </div>
      </CardBody>
    </Card>
  );
}
