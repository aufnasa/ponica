import { useState, type MouseEvent } from "react";
import type { AiScanResult, Stage } from "@ponica/shared";
import { nextStage } from "@ponica/shared";
import { useTranslation } from "react-i18next";
import type { PhotoViewerOriginRect } from "@/components/ui/PhotoViewer";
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
 * Non-destructive AI result card (the instrument-card composition). Never auto-advances
 * the stage: the "Kemas kini peringkat" action only offers the batch's actual next stage, and
 * only when the AI estimate matches it. The AI-suggestion disclaimer is always a `.note`.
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
  const [photoOrigin, setPhotoOrigin] = useState<PhotoViewerOriginRect | null>(null);
  const canApply = suggestedStage !== null && nextStage(currentStage) === suggestedStage;
  const showStageDiff = suggestedStage !== null && suggestedStage !== currentStage;

  // Capture the thumbnail's viewport rect so the viewer can materialise from it.
  const openPhoto = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setPhotoOrigin({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    setPhotoOpen(true);
  };

  return (
    <Card className="wb-scan-result" data-testid="scan-result">
      <CardBody>
        <div className="wb-scan-result">
          {photoUrl ? (
            <>
              <button
                type="button"
                className="wb-scan-photo-btn"
                onClick={openPhoto}
                aria-label={t("result.photoAlt")}
              >
                <img
                  className="wb-scan-result-photo"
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
                originRect={photoOrigin}
                onClose={() => setPhotoOpen(false)}
              />
            </>
          ) : null}

          <div className="wb-scan-result-head">
            <HealthBadge status={result.health_status} />
            <h3 className="wb-scan-result-label">{t("result.summaryTitle")}</h3>
            <p className="wb-scan-result-summary">{result.summary}</p>
          </div>

          <div className="wb-scan-result-grid">
            <section className="wb-scan-result-block" aria-label={t("result.issuesTitle")}>
              <h3 className="wb-scan-result-label">{t("result.issuesTitle")}</h3>
              {result.issues_detected.length > 0 ? (
                <ul className="wb-scan-result-list">
                  {result.issues_detected.map((issue, index) => (
                    <li key={`${index}-${issue}`}>{issue}</li>
                  ))}
                </ul>
              ) : (
                <p className="wb-scan-result-empty">{t("result.noIssues")}</p>
              )}
            </section>

            <section className="wb-scan-result-block" aria-label={t("result.actionTitle")}>
              <h3 className="wb-scan-result-label">{t("result.actionTitle")}</h3>
              <p className="wb-scan-result-action">{result.recommended_action}</p>
            </section>
          </div>

          <div className="wb-scan-result-stage">
            <span className="wb-scan-result-label">{t("result.estimatedStage")}</span>
            <Badge tone="neutral">{estimatedStage}</Badge>
          </div>

          {stageUpdated ? <Note tone="leaf">{t("result.stageUpdated")}</Note> : null}

          {showStageDiff && !stageUpdated ? (
            canApply ? (
              <div className="wb-scan-stage-update">
                <p className="wb-scan-stage-update-copy">{t("result.stageDiff")}</p>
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
            ) : (
              <Note tone="info">{t("result.stageNotNext")}</Note>
            )
          ) : null}

          <Note tone="inset" className="wb-scan-ai-note">
            {t("result.footnote")}
          </Note>
        </div>
      </CardBody>
    </Card>
  );
}
