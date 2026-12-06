import { useTranslation } from "@/lib/i18n";
import { AppLink } from "../ui/TextLink";
import { EmptyState } from "../ui/EmptyState";
import { PageHead } from "../ui/PageHead";
import { IconLeaf } from "../ui/icons";

/** Catch-all route rendered inside the shell so navigation stays available. */
export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="page page-not-found" data-testid="page-not-found">
      <PageHead title={t("empty.notFoundTitle")} sub={t("empty.notFoundBody")} />
      <EmptyState
        icon={<IconLeaf />}
        title={t("empty.notFoundTitle")}
        description={t("empty.notFoundBody")}
        action={
          <AppLink className="btn btn--primary" to="/">
            {t("empty.backHome")}
          </AppLink>
        }
      />
    </div>
  );
}
