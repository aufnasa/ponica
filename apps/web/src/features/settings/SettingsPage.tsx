/** Tetapan — language, display, reminders, systems, account, data, about. Design-system §8.7. */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  Locale,
  SessionResponse,
  ThemePreference,
  UpdateSettingsInput,
  UserSettings,
} from "@ponica/shared";
import {
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Note,
  PageHead,
  Segmented,
  Skeleton,
  Switch,
  TextLink,
} from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import {
  queryClient,
  queryKeys,
  useDeleteAccount,
  useSession,
  useSignOut,
  useSystems,
  useUpdateSettings,
  useVersion,
} from "@/lib/hooks";
import { setLocale, useLocale } from "@/lib/i18n";
import { usePushState } from "@/lib/push";
import { useTheme } from "@/lib/theme";
import { navigateTo } from "@/router";
import "./tetapan.css";

const THEME_OPTIONS: ThemePreference[] = ["system", "light", "dark"];
type PushTone = "ok" | "warn" | "danger" | "neutral";

export default function SettingsPage() {
  const { t } = useTranslation("settings");
  const locale = useLocale();
  const { preference, resolved, setPreference } = useTheme();
  const push = usePushState();

  const sessionQuery = useSession();
  const systemsQuery = useSystems();
  const versionQuery = useVersion();
  const updateSettings = useUpdateSettings();
  const signOut = useSignOut();
  const deleteAccount = useDeleteAccount();

  const [optimistic, setOptimistic] = useState<Partial<UserSettings>>({});
  const [testFeedback, setTestFeedback] = useState<number | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteConfirmError, setDeleteConfirmError] = useState<string | null>(null);
  const [signOutOpen, setSignOutOpen] = useState(false);

  const user = sessionQuery.data?.user ?? null;
  const settings = sessionQuery.data?.settings ?? null;

  useEffect(() => {
    if (updateSettings.isError) setOptimistic({});
  }, [updateSettings.isError]);

  useEffect(() => {
    if (signOut.isSuccess) navigateTo("/masuk");
  }, [signOut.isSuccess]);

  useEffect(() => {
    if (deleteAccount.isSuccess) navigateTo("/masuk");
  }, [deleteAccount.isSuccess]);

  const pushStatus = useMemo<{ tone: PushTone; label: string; detail: string }>(() => {
    if (!push.supported) {
      return {
        tone: "neutral",
        label: t("push.badge.unsupported"),
        detail: t("push.status.unsupported"),
      };
    }
    if (push.loading) {
      return { tone: "neutral", label: t("push.badge.checking"), detail: t("push.status.loading") };
    }
    if (push.permission === "denied") {
      return { tone: "danger", label: t("push.badge.blocked"), detail: t("push.status.denied") };
    }
    if (push.subscribed) {
      return { tone: "ok", label: t("push.badge.on"), detail: t("push.status.granted") };
    }
    return { tone: "warn", label: t("push.badge.off"), detail: t("push.status.unsubscribed") };
  }, [push.supported, push.loading, push.permission, push.subscribed, t]);

  function settingValue<K extends keyof UserSettings>(key: K, fallback: UserSettings[K]): UserSettings[K] {
    const override = optimistic[key];
    if (override !== undefined) return override as UserSettings[K];
    if (settings) return settings[key];
    return fallback;
  }

  function persistSettings(patch: UpdateSettingsInput) {
    setOptimistic((previous) => ({ ...previous, ...patch }));
    updateSettings.mutate(patch);
  }

  function handleLanguage(next: Locale) {
    if (next === locale) return;
    setLocale(next);
    updateSettings.mutate({ language: next });
  }

  function handleTheme(next: ThemePreference) {
    if (next === preference) return;
    setPreference(next, { syncServer: false });
    queryClient.setQueryData<SessionResponse>(queryKeys.session, (current) => {
      if (!current?.settings) return current;
      return { ...current, settings: { ...current.settings, theme: next } };
    });
    updateSettings.mutate({ theme: next });
  }

  async function handleEnablePush() {
    setTestFeedback(null);
    await push.enable();
  }

  async function handleDisablePush() {
    setTestFeedback(null);
    await push.disable();
  }

  async function handleTestPush() {
    const sent = await push.test();
    setTestFeedback(sent);
  }

  function handleDeleteAccount() {
    if (deleteConfirm !== "DELETE") {
      setDeleteConfirmError(t("data.confirmError"));
      return;
    }
    setDeleteConfirmError(null);
    deleteAccount.mutate();
  }

  function renderVersion() {
    if (versionQuery.isPending) return <Skeleton lines={2} />;
    if (versionQuery.isError) {
      return (
        <ErrorState
          error={versionQuery.error}
          onRetry={() => void versionQuery.refetch()}
          title={t("version.error")}
        />
      );
    }
    const version = versionQuery.data;
    if (!version) return <Skeleton lines={2} />;
    return (
      <>
        <dl className="page-tetapan__pairs">
          <div className="page-tetapan__pair">
            <dt>{t("version.current")}</dt>
            <dd className="page-tetapan__mono">{version.current}</dd>
          </div>
          {version.latest !== null ? (
            <div className="page-tetapan__pair">
              <dt>{t("version.latest")}</dt>
              <dd className="page-tetapan__mono">{version.latest}</dd>
            </div>
          ) : null}
        </dl>

        {version.updateAvailable && version.latest !== null ? (
          <Note tone="info" title={t("version.updateAvailable", { version: version.latest })}>
            <p className="page-tetapan__body">{t("version.updateHint")}</p>
            {version.releaseUrl ? (
              <div className="page-tetapan__inline-action">
                <TextLink href={version.releaseUrl}>{t("version.releaseLink")}</TextLink>
              </div>
            ) : null}
          </Note>
        ) : version.latest === null ? (
          <Note tone="inset">{t("version.unavailable")}</Note>
        ) : (
          <p className="page-tetapan__meta">{t("version.upToDate")}</p>
        )}

        {version.checkedAt !== null ? (
          <p className="page-tetapan__meta">
            {t("version.checkedAt", { when: formatDateTime(version.checkedAt, locale) })}
          </p>
        ) : null}
      </>
    );
  }


  if (sessionQuery.isPending) {
    return (
      <div className="page page-tetapan" data-testid="page-tetapan">
        <PageHead title={t("title")} sub={t("sub")} />
        <Skeleton lines={8} />
      </div>
    );
  }

  if (sessionQuery.isError) {
    return (
      <div className="page page-tetapan" data-testid="page-tetapan">
        <PageHead title={t("title")} sub={t("sub")} />
        <ErrorState
          error={sessionQuery.error}
          onRetry={() => void sessionQuery.refetch()}
          title={t("error")}
        />
      </div>
    );
  }

  if (!sessionQuery.data?.authenticated) {
    return (
      <div className="page page-tetapan" data-testid="page-tetapan">
        <PageHead title={t("title")} sub={t("sub")} />
        <EmptyState
          title={t("session.expiredTitle")}
          description={t("session.expiredBody")}
          action={
            <Button variant="primary" onClick={() => navigateTo("/masuk")}>
              {t("session.signIn")}
            </Button>
          }
        />
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="page page-tetapan" data-testid="page-tetapan">
        <PageHead title={t("title")} sub={t("sub")} />
        <Skeleton lines={8} />
      </div>
    );
  }

  return (
    <div className="page page-tetapan" data-testid="page-tetapan">
      <PageHead title={t("title")} sub={t("sub")} />

      <div className="page-tetapan__sections">
        <Card className="page-tetapan__card">
          <CardBody className="page-tetapan__stack">
            <h2 className="page-tetapan__title">{t("language.title")}</h2>
            <p className="page-tetapan__body">{t("language.body")}</p>
            <Segmented<Locale>
              name="settings-language"
              label={t("language.label")}
              value={locale}
              options={[
                { value: "ms", label: t("language.ms") },
                { value: "en", label: t("language.en") },
              ]}
              onChange={handleLanguage}
              data-testid="settings-language"
            />
          </CardBody>
        </Card>

        <Card className="page-tetapan__card">
          <CardBody className="page-tetapan__stack">
            <h2 className="page-tetapan__title">{t("theme.title")}</h2>
            <p className="page-tetapan__body">{t("theme.body")}</p>
            <Segmented<ThemePreference>
              name="settings-theme"
              label={t("theme.label")}
              value={preference}
              options={THEME_OPTIONS.map((option) => ({
                value: option,
                label: t(`theme.${option}`),
              }))}
              onChange={handleTheme}
              data-testid="settings-theme"
            />
            <p className="page-tetapan__meta">
              {t("theme.resolved", {
                theme: resolved === "dark" ? t("theme.dark") : t("theme.light"),
              })}
            </p>
          </CardBody>
        </Card>

        <Card className="page-tetapan__card" data-testid="settings-push">
          <CardBody className="page-tetapan__stack">
            <h2 className="page-tetapan__title">{t("push.title")}</h2>
            <p className="page-tetapan__body">{t("push.body")}</p>

            <div className="page-tetapan__status">
              <Badge tone={pushStatus.tone} dot>
                {pushStatus.label}
              </Badge>
            </div>
            <p className="page-tetapan__meta">{pushStatus.detail}</p>

            {push.error ? <Note tone="danger">{push.error}</Note> : null}
            {typeof testFeedback === "number" && testFeedback > 0 ? (
              <Note tone="leaf">{t("push.testSent", { total: testFeedback })}</Note>
            ) : null}
            {testFeedback === 0 && !push.error ? (
              <Note tone="inset">{t("push.testNone")}</Note>
            ) : null}

            <div className="page-tetapan__actions">
              {push.supported && !push.subscribed && push.permission !== "denied" ? (
                <Button
                  variant="primary"
                  loading={push.busy}
                  onClick={() => {
                    void handleEnablePush();
                  }}
                >
                  {t("push.enable")}
                </Button>
              ) : null}
              {push.supported && push.subscribed ? (
                <>
                  <Button
                    variant="secondary"
                    loading={push.busy}
                    onClick={() => {
                      void handleTestPush();
                    }}
                  >
                    {t("push.test")}
                  </Button>
                  <Button
                    variant="ghost"
                    loading={push.busy}
                    onClick={() => {
                      void handleDisablePush();
                    }}
                  >
                    {t("push.disable")}
                  </Button>
                </>
              ) : null}
            </div>

            <h3 className="page-tetapan__subtitle">{t("push.typesTitle")}</h3>
            <p className="page-tetapan__body">{t("push.typesHint")}</p>
            <div className="page-tetapan__switch-list">
              <Switch
                id="push-germinate"
                checked={settingValue("pushGerminate", true)}
                onChange={(checked) => persistSettings({ pushGerminate: checked })}
                label={t("push.germinate")}
              />
              <Switch
                id="push-ab"
                checked={settingValue("pushAb", true)}
                onChange={(checked) => persistSettings({ pushAb: checked })}
                label={t("push.ab")}
              />
              <Switch
                id="push-harvest"
                checked={settingValue("pushHarvest", true)}
                onChange={(checked) => persistSettings({ pushHarvest: checked })}
                label={t("push.harvest")}
              />
            </div>
          </CardBody>
        </Card>

        <Card className="page-tetapan__card">
          <CardBody className="page-tetapan__stack">
            <h2 className="page-tetapan__title">{t("systems.title")}</h2>
            <p className="page-tetapan__body">{t("systems.body")}</p>
            {systemsQuery.isPending ? (
              <Skeleton lines={1} />
            ) : systemsQuery.isError ? (
              <Note tone="warn">{t("systems.error")}</Note>
            ) : systemsQuery.data ? (
              <p className="page-tetapan__meta">
                {t("systems.count", { total: systemsQuery.data.systems.length })}
              </p>
            ) : null}
            <div className="page-tetapan__inline-action">
              <TextLink to="/sistem">{t("systems.manage")}</TextLink>
            </div>
          </CardBody>
        </Card>

        <Card className="page-tetapan__card">
          <CardBody className="page-tetapan__stack">
            <h2 className="page-tetapan__title">{t("account.title")}</h2>
            <dl className="page-tetapan__pairs">
              <div className="page-tetapan__pair">
                <dt>{t("account.email")}</dt>
                <dd>{user?.email}</dd>
              </div>
              <div className="page-tetapan__pair">
                <dt>{t("account.roleLabel")}</dt>
                <dd>{user?.isOwner ? t("account.role") : t("account.roleMember")}</dd>
              </div>
            </dl>

            {user?.isOwner ? (
              <Switch
                id="settings-signups"
                checked={settingValue("signupsOpen", false)}
                onChange={(checked) => persistSettings({ signupsOpen: checked })}
                label={t("account.signups.label")}
                description={t("account.signups.hint")}
                data-testid="settings-signups"
              />
            ) : null}
          </CardBody>
        </Card>

        <Card className="page-tetapan__card">
          <CardBody className="page-tetapan__stack">
            <h2 className="page-tetapan__title">{t("data.title")}</h2>
            <p className="page-tetapan__body">{t("data.body")}</p>

            {!deleteOpen ? (
              <div className="page-tetapan__actions">
                <Button
                  variant="danger"
                  disabled={deleteAccount.isPending}
                  onClick={() => setDeleteOpen(true)}
                >
                  {t("data.delete")}
                </Button>
              </div>
            ) : (
              <div className="page-tetapan__confirm">
                <Note tone="danger" title={t("data.confirmTitle")}>
                  <p className="page-tetapan__body">{t("data.confirmBody")}</p>
                </Note>
                <Field
                  label={t("data.confirmLabel")}
                  htmlFor="settings-delete-confirm"
                  error={deleteConfirmError ?? undefined}
                >
                  <Input
                    id="settings-delete-confirm"
                    autoFocus
                    value={deleteConfirm}
                    onChange={(event) => {
                      setDeleteConfirm(event.target.value);
                      setDeleteConfirmError(null);
                    }}
                    placeholder={t("data.confirmPlaceholder")}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={deleteAccount.isPending}
                  />
                </Field>
                {deleteAccount.isError ? (
                  <p className="page-tetapan__error" role="alert">
                    {t("data.error")}
                  </p>
                ) : null}
                <div className="page-tetapan__actions">
                  <Button
                    variant="danger"
                    loading={deleteAccount.isPending}
                    onClick={handleDeleteAccount}
                  >
                    {t("data.submit")}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={deleteAccount.isPending}
                    onClick={() => {
                      setDeleteOpen(false);
                      setDeleteConfirm("");
                      setDeleteConfirmError(null);
                    }}
                  >
                    {t("data.cancel")}
                  </Button>
                </div>
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="page-tetapan__card" data-testid="settings-version">
          <CardBody className="page-tetapan__stack">
            <h2 className="page-tetapan__title">{t("version.title")}</h2>
            <p className="page-tetapan__body">{t("version.body")}</p>
            {renderVersion()}
            <div className="page-tetapan__actions">
              <Button
                variant="secondary"
                loading={versionQuery.isFetching}
                onClick={() => void versionQuery.refetch()}
              >
                {t("version.check")}
              </Button>
            </div>
            <Note tone="inset" title={t("version.selfHostedTitle")}>
              {t("version.selfHostedBody")}
            </Note>
          </CardBody>
        </Card>
      </div>

      <div className="page-tetapan__footer" data-testid="settings-signout">
        {signOutOpen ? (
            <Card className="page-tetapan__card">
            <CardBody className="page-tetapan__stack">
              <h2 className="page-tetapan__title">{t("signOut.title")}</h2>
              <p className="page-tetapan__body">{t("signOut.body")}</p>
              <div className="page-tetapan__actions">
                <Button
                  variant="danger"
                  autoFocus
                  loading={signOut.isPending}
                  onClick={() => signOut.mutate()}
                >
                  {t("signOut.confirm")}
                </Button>
                <Button
                  variant="secondary"
                  disabled={signOut.isPending}
                  onClick={() => setSignOutOpen(false)}
                >
                  {t("signOut.cancel")}
                </Button>
              </div>
            </CardBody>
          </Card>
        ) : (
          <Button variant="danger" block onClick={() => setSignOutOpen(true)}>
              {t("signOut.label")}
          </Button>
        )}
      </div>
    </div>
  );
}
