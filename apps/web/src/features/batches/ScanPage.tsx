import type { ChangeEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { Stage } from "@ponica/shared";
import { cropName } from "@ponica/shared";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  compressImage,
  navigateTo,
  revokePreviewUrl,
  useAdvanceStage,
  useAiScan,
  useBatch,
  useBatchId,
} from "./shell";
import { Button, Card, CardBody, ErrorState, Note, PageHead, Section, Skeleton, Spinner } from "./ui";
import { ScanResultCard } from "./ScanResultCard";
import { useLocale } from "./labels";
import { CameraIcon, ImageIcon, RefreshIcon } from "./icons";
import "./scan.css";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const SUPPORTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type Phase = "idle" | "preview" | "analysing" | "result" | "error";

type FailureKind = "offline" | "limit" | "unavailable" | "tooLarge" | "unsupported" | "rateLimited" | "generic";

interface PhotoState {
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
}

function failureKindFor(error: unknown, online: boolean): FailureKind {
  if (!online) return "offline";
  if (error instanceof ApiError) {
    switch (error.code) {
      case "AI_DAILY_LIMIT_REACHED":
        return "limit";
      case "AI_UNAVAILABLE":
        return "unavailable";
      case "UPLOAD_TOO_LARGE":
        return "tooLarge";
      case "UNSUPPORTED_IMAGE":
        return "unsupported";
      case "RATE_LIMITED":
        return "rateLimited";
      default:
        return error.status === 0 ? "offline" : "generic";
    }
  }
  return "generic";
}

function useOnline(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);
  return online;
}

/**
 * Imbas AI (§8.5): capture or pick a photo → compressed ≤1024 px preview → analysing with
 * cancel → non-destructive result card → log already saved by the mutation. The stage diff
 * chip is the only write, and it is explicit.
 */
export default function ScanPage() {
  const batchId = useBatchId();
  const { t } = useTranslation("scan");
  const { t: tc } = useTranslation("common");
  const locale = useLocale();
  const online = useOnline();

  const batchQuery = useBatch(batchId);
  const scan = useAiScan({ suppressErrorToast: true });
  const advance = useAdvanceStage();

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const requestRef = useRef(0);

  const [phase, setPhase] = useState<Phase>("idle");
  const [photo, setPhotoState] = useState<PhotoState | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [stageUpdated, setStageUpdated] = useState(false);

  useEffect(
    () => () => {
      if (previewUrlRef.current !== null) revokePreviewUrl(previewUrlRef.current);
    },
    [],
  );

  const batch = batchQuery.data?.batch ?? null;
  const scanResponse = scan.data ?? null;
  const kind = phase === "error" ? failureKindFor(scan.error, online) : null;
  const retryAfterSeconds = scan.error instanceof ApiError ? scan.error.retryAfterSeconds : undefined;
  const retryable =
    kind === "offline" || kind === "unavailable" || kind === "rateLimited" || kind === "generic";

  function applyPhoto(next: PhotoState | null) {
    if (previewUrlRef.current !== null) {
      revokePreviewUrl(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (next !== null) previewUrlRef.current = next.previewUrl;
    setPhotoState(next);
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    input.value = "";

    if (file === null) {
      setCaptureError(t("capture.cancelled"));
      return;
    }
    if (!SUPPORTED_IMAGE_TYPES.has(file.type)) {
      setCaptureError(t("capture.unsupported"));
      return;
    }

    setCaptureError(null);
    setPreparing(true);
    try {
      const compressed = await compressImage(file);
      if (compressed.blob.size > MAX_UPLOAD_BYTES) {
        setCaptureError(t("capture.tooLarge"));
        return;
      }
      requestRef.current += 1;
      scan.reset();
      setStageUpdated(false);
      applyPhoto({
        blob: compressed.blob,
        previewUrl: compressed.previewUrl,
        width: compressed.width,
        height: compressed.height,
      });
      setPhase("preview");
    } catch {
      setCaptureError(t("capture.processFailed"));
    } finally {
      setPreparing(false);
    }
  }

  function analyse() {
    if (photo === null) return;
    if (!online) {
      setPhase("error");
      return;
    }
    const token = requestRef.current + 1;
    requestRef.current = token;
    setStageUpdated(false);
    setPhase("analysing");
    scan.mutate(
      { batchId, file: photo.blob },
      {
        onSuccess: () => {
          if (requestRef.current === token) setPhase("result");
        },
        onError: () => {
          if (requestRef.current === token) setPhase("error");
        },
      },
    );
  }

  function cancelScan() {
    requestRef.current += 1;
    scan.reset();
    setPhase(photo === null ? "idle" : "preview");
  }

  function changePhoto() {
    requestRef.current += 1;
    scan.reset();
    setStageUpdated(false);
    setCaptureError(null);
    applyPhoto(null);
    setPhase("idle");
  }

  function applyStage(stage: Stage) {
    advance.mutate(
      { batchId, stage },
      {
        onSuccess: () => setStageUpdated(true),
      },
    );
  }

  if (batchQuery.isLoading) {
    return (
      <div className="page page-scan" data-testid="page-scan">
        <PageHead title={t("title")} backTo={`/batch/${batchId}`} />
        <Skeleton lines={5} />
      </div>
    );
  }

  if (batch === null) {
    return (
      <div className="page page-scan" data-testid="page-scan">
        <PageHead title={t("title")} backTo={`/batch/${batchId}`} />
        <ErrorState
          error={batchQuery.error}
          onRetry={() => {
            void batchQuery.refetch();
          }}
        />
      </div>
    );
  }

  return (
    <div className="page page-scan" data-testid="page-scan">
      <PageHead title={t("title")} sub={cropName(batch.crop, locale)} backTo={`/batch/${batchId}`} />

      {!online && phase !== "error" ? (
        <Note tone="warn" title={t("error.offline")}>
          {t("error.offlineHint")}
        </Note>
      ) : null}

      {phase === "idle" ? (
        <Section title={t("capture.title")}>
          <Card>
            <CardBody>
            <div className="wb-scan-capture">
              <p className="wb-scan-lead">{t("capture.description")}</p>
              <div className="wb-scan-actions">
                <Button
                  variant="primary"
                  icon={<CameraIcon />}
                  disabled={preparing}
                  onClick={() => cameraInputRef.current?.click()}
                >
                  {t("capture.camera")}
                </Button>
                <Button
                  variant="secondary"
                  icon={<ImageIcon />}
                  disabled={preparing}
                  onClick={() => galleryInputRef.current?.click()}
                >
                  {t("capture.upload")}
                </Button>
              </div>
              <p className="wb-scan-hint">{t("capture.hint")}</p>
              <p className="wb-scan-file-hint">{t("capture.fileHint")}</p>
              {preparing ? (
                <div className="wb-scan-preparing">
                  <Spinner label={t("capture.preparing")} />
                  <span className="wb-scan-hint">{t("capture.preparing")}</span>
                </div>
              ) : null}
              {captureError !== null ? <Note tone="warn">{captureError}</Note> : null}
            </div>
            <input
              ref={cameraInputRef}
              className="wb-scan-file"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              tabIndex={-1}
              aria-label={t("capture.inputLabel")}
              data-testid="scan-input"
              onChange={handleFile}
            />
            <input
              ref={galleryInputRef}
              className="wb-scan-file"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              tabIndex={-1}
              aria-label={t("capture.upload")}
              onChange={handleFile}
            />
          </CardBody>
          </Card>
        </Section>
      ) : null}

      {phase === "preview" && photo !== null ? (
        <Section title={t("preview.title")}>
          <Card>
            <CardBody>
            <div className="wb-scan-preview">
              <img className="wb-scan-preview-img" src={photo.previewUrl} alt={t("preview.photoAlt")} />
              <p className="wb-scan-preview-meta">
                <span className="wb-scan-dimensions">
                  {t("preview.dimensions", { width: photo.width, height: photo.height })}
                </span>
                <span className="wb-scan-hint">{t("preview.ready")}</span>
              </p>
              <p className="wb-scan-hint">{t("preview.note")}</p>
              <div className="wb-scan-actions">
                <Button variant="secondary" onClick={changePhoto}>
                  {t("preview.change")}
                </Button>
                <Button variant="primary" icon={<CameraIcon />} disabled={!online} onClick={analyse}>
                  {t("preview.analyse")}
                </Button>
              </div>
            </div>
          </CardBody>
          </Card>
        </Section>
      ) : null}

      {phase === "analysing" ? (
        <div className="wb-scan-analysing" data-testid="scan-analyzing">
          <Card>
            <CardBody>
            <div className="wb-scan-analysing-body">
              <Spinner label={t("analysing.label")} />
              <p className="wb-scan-analysing-title">{t("analysing.label")}</p>
              <p className="wb-scan-hint">{t("analysing.hint")}</p>
              {photo !== null ? (
                <img
                  className="wb-scan-analysing-thumb"
                  src={photo.previewUrl}
                  alt={t("preview.photoAlt")}
                />
              ) : null}
              <Button variant="secondary" onClick={cancelScan}>
                {t("analysing.cancel")}
              </Button>
            </div>
          </CardBody>
          </Card>
        </div>
      ) : null}

      {phase === "result" && scanResponse !== null ? (
        <>
          <Section title={t("result.title")} meta={t("result.saved")}>
            <ScanResultCard
              result={scanResponse.result}
              photoUrl={scanResponse.log.photoUrl ?? photo?.previewUrl ?? null}
              currentStage={batch.stage}
              suggestedStage={scanResponse.suggestedStage}
              onUpdateStage={applyStage}
              stageUpdatePending={advance.isPending}
              stageUpdated={stageUpdated}
            />
          </Section>
          <div className="wb-scan-result-actions">
            <Button variant="secondary" onClick={changePhoto}>
              {t("result.scanAnother")}
            </Button>
            <Button variant="primary" onClick={() => navigateTo(`/batch/${batchId}`)} data-testid="scan-save">
              {t("result.done")}
            </Button>
          </div>
        </>
      ) : null}

      {phase === "error" && kind !== null ? (
        <Section title={t("error.title")}>
          <Card>
            <CardBody>
            <div className="wb-scan-failure">
              <FailureNote kind={kind} retryAfterSeconds={retryAfterSeconds} />
              {photo !== null ? (
                <img className="wb-scan-failure-thumb" src={photo.previewUrl} alt={t("preview.photoAlt")} />
              ) : null}
              <div className="wb-scan-actions">
                {kind === "limit" ? (
                  <Button variant="primary" onClick={() => navigateTo(`/batch/${batchId}`)}>
                    {t("error.backToBatch")}
                  </Button>
                ) : retryable ? (
                  <Button
                    variant="primary"
                    icon={<RefreshIcon />}
                    disabled={!online}
                    onClick={analyse}
                    data-testid="scan-retry"
                  >
                    {t("error.retry")}
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={changePhoto}>
                  {t("preview.change")}
                </Button>
              </div>
            </div>
          </CardBody>
          </Card>
        </Section>
      ) : null}
    </div>
  );
}

function FailureNote({ kind, retryAfterSeconds }: { kind: FailureKind; retryAfterSeconds?: number }) {
  const { t } = useTranslation("scan");
  const { t: tc } = useTranslation("common");

  switch (kind) {
    case "offline":
      return (
        <Note tone="warn" title={t("error.offline")}>
          {t("error.offlineHint")}
        </Note>
      );
    case "limit":
      return (
        <Note tone="danger" title={t("error.dailyLimitTitle")}>
          {tc("errors.aiLimit")}
        </Note>
      );
    case "unavailable":
      return (
        <Note tone="danger" title={t("error.unavailableTitle")}>
          {t("error.unavailable")}
        </Note>
      );
    case "tooLarge":
      return (
        <Note tone="danger" title={t("error.tooLargeTitle")}>
          {t("capture.tooLarge")}
        </Note>
      );
    case "unsupported":
      return (
        <Note tone="danger" title={t("error.unsupportedTitle")}>
          {t("capture.unsupported")}
        </Note>
      );
    case "rateLimited":
      return (
        <Note tone="warn" title={t("error.rateLimitedTitle")}>
          {retryAfterSeconds !== undefined && retryAfterSeconds > 0
            ? t("error.retryIn", { seconds: retryAfterSeconds })
            : t("error.generic")}
        </Note>
      );
    case "generic":
      return <Note tone="danger">{t("error.generic")}</Note>;
  }
}
