/** Tetapan — language, display, reminders, systems, users, data, about. Design-system §8.7. */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  Locale,
  SessionResponse,
  ThemePreference,
  UpdateSettingsInput,
  User,
  UserSettings,
} from "@ponica/shared";
import { createUserSchema } from "@ponica/shared";
import { ApiError } from "@/lib/api";
import { IconTrash, IconUserPlus } from "@/components/ui/icons";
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
  useAddUser,
  useDeleteAccount,
  useRemoveUser,
  useSession,
  useSignOut,
  useSystems,
  useUpdateSettings,
  useUsers,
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
  const { t: tCommon } = useTranslation("common");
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
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [addEmail, setAddEmail] = useState("");
  const [addName, setAddName] = useState("");
  const [addErrors, setAddErrors] = useState<{ email?: string; name?: string }>({});
  const [addedUserEmail, setAddedUserEmail] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const user = sessionQuery.data?.user ?? null;
  const settings = sessionQuery.data?.settings ?? null;
  const isOwner = user?.isOwner === true;

  const usersQuery = useUsers(isOwner);
  const addUser = useAddUser({ suppressErrorToast: true });
  const removeUser = useRemoveUser({ suppressErrorToast: true });

  useEffect(() => {
    if (updateSettings.isError) setOptimistic({});
  }, [updateSettings.isError]);

  // Sign-out is owned by the shell (`useSignOut` does a full `location.replace("/masuk")`
  // so no mounted query can refetch with the dead cookie); only account deletion needs
  // this screen to navigate away.
  useEffect(() => {
    if (deleteAccount.isSuccess) navigateTo("/masuk");
  }, [deleteAccount.isSuccess]);

  useEffect(() => {
    if (!addUser.isSuccess || !addUser.data) return;
    setAddedUserEmail(addUser.data.user.email);
    setAddUserOpen(false);
    setAddEmail("");
    setAddName("");
    setAddErrors({});
    addUser.reset();
  }, [addUser.isSuccess, addUser.data]);

  useEffect(() => {
    if (!removeUser.isSuccess) return;
    setRemovingId(null);
    removeUser.reset();
  }, [removeUser.isSuccess]);

  const householdUsers = useMemo<User[]>(() => {
    const list = [...(usersQuery.data?.users ?? [])];
    return list.sort((a, b) => {
      if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
      return a.createdAt - b.createdAt;
    });
  }, [usersQuery.data]);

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

  function displayUserName(member: User): string {
    const name = member.name?.trim();
    return name && name.length > 0 ? name : member.email;
  }

  function openAddUser() {
    addUser.reset();
    setAddErrors({});
    setAddedUserEmail(null);
    setAddEmail("");
    setAddName("");
    setAddUserOpen(true);
  }

  function closeAddUser() {
    if (addUser.isPending) return;
    addUser.reset();
    setAddErrors({});
    setAddEmail("");
    setAddName("");
    setAddUserOpen(false);
  }

  function addUserEmailError(): string | undefined {
    if (addErrors.email) return addErrors.email;
    if (
      addUser.isError &&
      addUser.error instanceof ApiError &&
      addUser.error.code === "EMAIL_TAKEN"
    ) {
      return t("account.users.emailTaken");
    }
    return undefined;
  }

  function handleAddUser() {
    const name = addName.trim();
    const parsed = createUserSchema.safeParse({
      email: addEmail.trim(),
      name: name === "" ? undefined : name,
    });
    if (!parsed.success) {
      const errors: { email?: string; name?: string } = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "email") {
          errors.email =
            addEmail.trim() === "" ? t("account.users.emailRequired") : t("account.users.emailInvalid");
        } else if (field === "name") {
          errors.name = t("account.users.nameTooLong");
        }
      }
      if (!errors.email && !errors.name) errors.email = t("account.users.emailInvalid");
      setAddErrors(errors);
      if (errors.email) document.getElementById("settings-add-user-email")?.focus();
      else if (errors.name) document.getElementById("settings-add-user-name")?.focus();
      return;
    }
    setAddErrors({});
    addUser.mutate(parsed.data);
  }

  function accountDeleteError(): string | null {
    if (!deleteAccount.isError) return null;
    if (deleteAccount.error instanceof ApiError && deleteAccount.error.code === "INVALID_INPUT") {
      return t("data.membersFirst");
    }
    return t("data.error");
  }

  function removeUserError(): string | null {
    if (!removeUser.isError) return null;
    return t("account.users.removeFailed");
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

        {isOwner ? (
          <Card className="page-tetapan__card" data-testid="settings-users">
            <CardBody className="page-tetapan__stack">
              <h2 className="page-tetapan__title">{t("account.users.title")}</h2>
              <p className="page-tetapan__body">{t("account.users.intro")}</p>

              <dl className="page-tetapan__pairs">
                <div className="page-tetapan__pair">
                  <dt>{t("account.email")}</dt>
                  <dd>{user?.email}</dd>
                </div>
              </dl>

              {usersQuery.isPending ? (
                <Skeleton lines={3} />
              ) : usersQuery.isError ? (
                <ErrorState
                  error={usersQuery.error}
                  onRetry={() => void usersQuery.refetch()}
                  title={t("account.users.title")}
                />
              ) : (
                <ul className="tetapan-users">
                  {householdUsers.map((member) => {
                    const label = displayUserName(member);
                    const removing = removingId === member.id;
                    return (
                      <li className="tetapan-user" data-testid="settings-user-row" key={member.id}>
                        <div className="tetapan-user__main">
                          <span className="tetapan-user__name">{label}</span>
                          {member.name?.trim() ? (
                            <span className="tetapan-user__email">{member.email}</span>
                          ) : null}
                        </div>
                        <div className="tetapan-user__meta">
                          <Badge tone={member.isOwner ? "leaf" : "neutral"}>
                            {member.isOwner
                              ? t("account.users.roleOwner")
                              : t("account.users.roleMember")}
                          </Badge>
                          <Badge tone={member.status === "active" ? "ok" : "warn"} dot>
                            {member.status === "active"
                              ? t("account.users.statusActive")
                              : t("account.users.statusInvited")}
                          </Badge>
                          {member.isOwner || removing ? null : (
                            <span className="tetapan-user__action">
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={<IconTrash size={16} />}
                                aria-label={`${t("account.users.remove")} ${label}`}
                                data-testid="settings-remove-user"
                                onClick={() => {
                                  removeUser.reset();
                                  setRemovingId(member.id);
                                }}
                              >
                                {t("account.users.remove")}
                              </Button>
                            </span>
                          )}
                        </div>
                        {member.isOwner || !removing ? null : (
                          <div className="tetapan-user__confirm">
                            <p className="page-tetapan__body">
                              {t("account.users.removeConfirm", { name: label })}
                            </p>
                            {removeUserError() ? (
                              <p className="page-tetapan__error" role="alert">
                                {removeUserError()}
                              </p>
                            ) : null}
                            <div className="page-tetapan__actions">
                              <Button
                                variant="danger"
                                loading={removeUser.isPending}
                                onClick={() => removeUser.mutate(member.id)}
                              >
                                {t("account.users.remove")}
                              </Button>
                              <Button
                                variant="secondary"
                                disabled={removeUser.isPending}
                                onClick={() => {
                                  setRemovingId(null);
                                  removeUser.reset();
                                }}
                              >
                                {tCommon("actions.cancel")}
                              </Button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              <Note tone="inset">{t("account.users.waiting")}</Note>

              {addedUserEmail ? (
                <Note tone="leaf">{t("account.users.added", { email: addedUserEmail })}</Note>
              ) : null}

              {!addUserOpen ? (
                <div className="page-tetapan__actions">
                  <Button
                    variant="primary"
                    icon={<IconUserPlus size={18} />}
                    onClick={openAddUser}
                    data-testid="settings-add-user"
                  >
                    {t("account.users.add")}
                  </Button>
                </div>
              ) : (
                <div className="tetapan-add-user">
                  <h3 className="page-tetapan__subtitle">{t("account.users.addTitle")}</h3>
                  <Field
                    label={t("account.users.email")}
                    htmlFor="settings-add-user-email"
                    error={addUserEmailError()}
                  >
                    <Input
                      id="settings-add-user-email"
                      data-testid="settings-add-user-email"
                      autoFocus
                      type="email"
                      inputMode="email"
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={addEmail}
                      onChange={(event) => {
                        setAddEmail(event.target.value);
                        setAddErrors((previous) => ({ ...previous, email: undefined }));
                        addUser.reset();
                      }}
                      disabled={addUser.isPending}
                    />
                  </Field>
                  <Field
                    label={t("account.users.name")}
                    htmlFor="settings-add-user-name"
                    error={addErrors.name}
                  >
                    <Input
                      id="settings-add-user-name"
                      data-testid="settings-add-user-name"
                      value={addName}
                      onChange={(event) => {
                        setAddName(event.target.value);
                        setAddErrors((previous) => ({ ...previous, name: undefined }));
                      }}
                      autoComplete="off"
                      disabled={addUser.isPending}
                    />
                  </Field>
                  {addUser.isError && !addUserEmailError() ? (
                    <Note tone="danger">{t("account.users.addFailed")}</Note>
                  ) : null}
                  <div className="page-tetapan__actions">
                    <Button
                      variant="primary"
                      loading={addUser.isPending}
                      onClick={handleAddUser}
                      data-testid="settings-add-user-submit"
                    >
                      {t("account.users.add")}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={closeAddUser}
                      disabled={addUser.isPending}
                    >
                      {tCommon("actions.cancel")}
                    </Button>
                  </div>
                </div>
              )}
            </CardBody>
          </Card>
        ) : (
          <Card className="page-tetapan__card">
            <CardBody className="page-tetapan__stack">
              <h2 className="page-tetapan__title">{t("account.title")}</h2>
              <dl className="page-tetapan__pairs">
                {user?.name ? (
                  <div className="page-tetapan__pair">
                    <dt>{t("account.name")}</dt>
                    <dd>{user.name}</dd>
                  </div>
                ) : null}
                <div className="page-tetapan__pair">
                  <dt>{t("account.email")}</dt>
                  <dd>{user?.email}</dd>
                </div>
                <div className="page-tetapan__pair">
                  <dt>{t("account.roleLabel")}</dt>
                  <dd>{t("account.users.roleMember")}</dd>
                </div>
              </dl>
              <div className="page-tetapan__status">
                <Badge tone="ok" dot>
                  {t("account.users.statusActive")}
                </Badge>
              </div>
              <Note tone="inset">{t("account.users.lockedNote")}</Note>
            </CardBody>
          </Card>
        )}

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
                    {accountDeleteError()}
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
