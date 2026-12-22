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
import {
  Button,
  Card,
  CardBody,
  ErrorState,
  Note,
  PageHead,
  Section,
  Skeleton,
  Spinner,
} from "./ui";
import { ScanResultCard } from "./ScanResultCard";
import { useLocale } from "./labels";
import { hapticError, hapticImpact, hapticSelection, hapticSuccess } from "@/lib/haptics";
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
 * Imbas AI (§8.5): scanner composition — an ink camera stage (full-bleed, thumb-zone
 * capture in a safe-area-aware sticky action bar) → compressed preview → analysing with
 * cancel → non-destructive result card. The stage photo is not clickable; the result photo
 * opens the opaque in-app lightbox. The stage diff chip is the only write, and it is explicit.
 */
export default function ScanPage() {
  const batchId = useBatchId();
  const { t } = useTranslation("scan");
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
  // Increments per accepted frame so the capture flash remounts and plays once.
  const [flashKey, setFlashKey] = useState(0);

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
      setFlashKey((current) => current + 1);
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
          if (requestRef.current !== token) return;
          setPhase("result");
          // The result arriving is a commit: confirm it on the same frame.
          hapticSuccess();
        },
        onError: () => {
          if (requestRef.current !== token) return;
          setPhase("error");
          hapticError();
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
        <div className="card">
          <div className="card-body">
            <Skeleton lines={3} />
          </div>
        </div>
        <div className="card">
          <div className="card-body">
            <Skeleton lines={2} />
          </div>
        </div>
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

  const stageTag =
    phase === "preview"
      ? t("preview.title")
      : phase === "analysing"
        ? t("analysing.label")
        : phase === "error"
          ? t("error.title")
          : null;

  return (
    <div className="page page-scan" data-testid="page-scan">
      <PageHead title={t("title")} sub={cropName(batch.crop, locale)} backTo={`/batch/${batchId}`} />

      {!online && phase !== "error" ? (
        <Note tone="warn" title={t("error.offline")}>
          {t("error.offlineHint")}
        </Note>
      ) : null}

      {phase !== "result" ? (
        <section className="wb-scan-stage" aria-label={t("capture.title")}>
          {flashKey > 0 ? (
            <span key={flashKey} className="wb-scan-flash" aria-hidden="true" />
          ) : null}
          {stageTag !== null ? <span className="wb-scan-stage-tag">{stageTag}</span> : null}

          {phase === "idle" ? (
            <div className="wb-scan-viewfinder">
              <span className="wb-scan-viewfinder-icon" aria-hidden="true">
                <CameraIcon size={32} />
              </span>
              <p className="wb-scan-viewfinder-title">{t("capture.title")}</p>
              <p className="wb-scan-viewfinder-text">{t("capture.description")}</p>
            </div>
          ) : null}

          {phase === "preview" && photo !== null ? (
            <img
              className="wb-scan-stage-photo"
              src={photo.previewUrl}
              alt={t("preview.photoAlt")}
            />
          ) : null}

          {phase === "analysing" ? (
            <div className="wb-scan-analysing" data-testid="scan-analyzing">
              {photo !== null ? (
                <>
                  <img
                    className="wb-scan-stage-photo wb-scan-stage-photo--dim"
                    src={photo.previewUrl}
                    alt={t("preview.photoAlt")}
                  />
                  <span className="wb-scan-stage-scrim" aria-hidden="true" />
                </>
              ) : null}
              <div className="wb-scan-analysing-card">
                <Spinner label={t("analysing.label")} />
                <p className="wb-scan-analysing-title">{t("analysing.label")}</p>
                <p className="wb-scan-analysing-hint">{t("analysing.hint")}</p>
                <span className="wb-scan-progress" aria-hidden="true">
                  <span />
                </span>
              </div>
            </div>
          ) : null}

          {phase === "error" && photo !== null ? (
            <img
              className="wb-scan-stage-photo wb-scan-stage-photo--dim"
              src={photo.previewUrl}
              alt={t("preview.photoAlt")}
            />
          ) : null}
        </section>
      ) : null}

      {phase === "idle" ? (
        <Card className="wb-scan-hints">
          <CardBody>
            <div className="wb-scan-hint-stack">
              <p className="wb-scan-lead">{t("capture.hint")}</p>
              <p className="wb-scan-file-hint">{t("capture.fileHint")}</p>
              {preparing ? (
                <div className="wb-scan-preparing">
                  <Spinner label={t("capture.preparing")} />
                  <span className="wb-scan-hint">{t("capture.preparing")}</span>
                </div>
              ) : null}
              {captureError !== null ? <Note tone="warn">{captureError}</Note> : null}
            </div>
          </CardBody>
        </Card>
      ) : null}

      {phase === "preview" && photo !== null ? (
        <Card className="wb-scan-hints">
          <CardBody>
            <div className="wb-scan-hint-stack">
              <p className="wb-scan-dimensions">{t("preview.dimensions", { width: photo.width, height: photo.height })}</p>
              <p className="wb-scan-hint">{t("preview.ready")}</p>
              <Note tone="info">{t("preview.note")}</Note>
            </div>
          </CardBody>
        </Card>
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
        </>
      ) : null}

      {phase === "error" && kind !== null ? (
        <Card className="wb-scan-failure">
          <CardBody>
            <div className="wb-scan-hint-stack">
              <FailureNote kind={kind} retryAfterSeconds={retryAfterSeconds} />
            </div>
          </CardBody>
        </Card>
      ) : null}

      {phase === "idle" ? (
        <div className="wb-scan-foot sticky-foot">
          <Button
            variant="secondary"
            block
            icon={<ImageIcon />}
            disabled={preparing}
            onClick={() => {
              hapticSelection();
              galleryInputRef.current?.click();
            }}
          >
            {t("capture.upload")}
          </Button>
          <Button
            variant="primary"
            block
            icon={<CameraIcon />}
            disabled={preparing}
            onClick={() => {
              hapticImpact();
              cameraInputRef.current?.click();
            }}
            data-testid="scan-camera"
          >
            {t("capture.camera")}
          </Button>
        </div>
      ) : null}

      {phase === "preview" ? (
        <div className="wb-scan-foot sticky-foot">
          <Button variant="secondary" block onClick={changePhoto}>
            {t("preview.change")}
          </Button>
          <Button variant="primary" block icon={<CameraIcon />} disabled={!online} onClick={analyse}>
            {t("preview.analyse")}
          </Button>
        </div>
      ) : null}

      {phase === "analysing" ? (
        <div className="wb-scan-foot sticky-foot">
          <Button variant="secondary" block onClick={cancelScan}>
            {t("analysing.cancel")}
          </Button>
        </div>
      ) : null}

      {phase === "result" ? (
        <div className="wb-scan-foot sticky-foot">
          <Button variant="secondary" block onClick={changePhoto}>
            {t("result.scanAnother")}
          </Button>
          <Button
            variant="primary"
            block
            onClick={() => navigateTo(`/batch/${batchId}`)}
            data-testid="scan-save"
          >
            {t("result.done")}
          </Button>
        </div>
      ) : null}

      {phase === "error" ? (
        <div className="wb-scan-foot sticky-foot">
          <Button variant="secondary" block onClick={changePhoto}>
            {t("preview.change")}
          </Button>
          {kind === "limit" ? (
            <Button variant="primary" block onClick={() => navigateTo(`/batch/${batchId}`)}>
              {t("error.backToBatch")}
            </Button>
          ) : retryable ? (
            <Button
              variant="primary"
              block
              icon={<RefreshIcon />}
              disabled={!online}
              onClick={analyse}
              data-testid="scan-retry"
            >
              {t("error.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}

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
