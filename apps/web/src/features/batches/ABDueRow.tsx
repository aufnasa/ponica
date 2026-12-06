import { taskStateFor } from "@ponica/shared";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card } from "./ui";
import { DropIcon } from "./icons";
import { useLocale } from "./labels";
import { formatDate, formatRelativeDay } from "./shell";
import "./batches-shared.css";

interface ABDueRowProps {
  nextAbDueAt: number | null;
  lastTopUpAt: number | null;
  now: number;
  onTopUp(): void;
}

/** "Larutan AB" + last top-up + next due (relative + absolute) + one Top-up action. */
export function ABDueRow({ nextAbDueAt, lastTopUpAt, now, onTopUp }: ABDueRowProps) {
  const { t } = useTranslation("batch");
  const { t: tc } = useTranslation("common");
  const locale = useLocale();

  const state = nextAbDueAt === null ? null : taskStateFor(nextAbDueAt, now);
  const tone = state === "overdue" ? "danger" : state === "due" ? "warn" : "ok";
  const stateLabel =
    state === "overdue" ? tc("status.overdue") : state === "due" ? tc("status.due") : tc("status.ok");

  return (
    <Card className="wb-ab-due">
      <div className="ab-due-row">
        <span className="icon-tile" aria-hidden="true">
          <DropIcon size={20} />
        </span>
        <div className="ab-due-text">
          <span className="wb-ab-due-title-row">
            <span className="ab-due-title">{t("ab.title")}</span>
            {state !== null ? (
              <Badge tone={tone} dot>
                {stateLabel}
              </Badge>
            ) : null}
          </span>
          <span className="ab-due-meta">
            {nextAbDueAt === null
              ? t("ab.notScheduled")
              : t("ab.nextDueLine", {
                  date: formatDate(nextAbDueAt, locale),
                  relative: formatRelativeDay(nextAbDueAt, locale, now),
                })}
          </span>
          <span className="ab-due-meta">
            {lastTopUpAt === null
              ? t("ab.never")
              : t("ab.lastTopUpLine", { date: formatDate(lastTopUpAt, locale) })}
          </span>
        </div>
        <Button variant="secondary" onClick={onTopUp}>
          {t("ab.topUp")}
        </Button>
      </div>
    </Card>
  );
}
