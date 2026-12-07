/**
 * Tetapan — settings card stack (design-system §8.5).
 *
 * Composition:
 * PageHead → section stack (`.section` + `.section-head` + `.card`/`.list--divided`/
 * `.row`/`.pair`) → a standalone destructive Log keluar row at the very bottom.
 * Feature content stays Ponica's: household accounts, theme, language, push
 * reminders, systems, account deletion, self-hosted version, sign out.
 *
 * All data flow, mutations, validation, i18n keys, aria wiring and QA test ids are
 * preserved from the previous screen; only the visual layer changed.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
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
import {
  IconChevronRight,
  IconCopy,
  IconInfo,
  IconLogout,
  IconMonitor,
  IconMoon,
  IconSun,
  IconSystems,
  IconTrash,
  IconUserPlus,
} from "@/components/ui/icons";
import {
  AppLink,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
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
import { usePushState, type PushTestResult } from "@/lib/push";
import { useTheme } from "@/lib/theme";
import { toast } from "@/lib/toast";
import { navigateTo } from "@/router";
import "./tetapan.css";

const THEME_OPTIONS: ThemePreference[] = ["system", "light", "dark"];

/**
 * Native-appearance theme control: the three choices are icon-only on screen
 * (device / sun / moon — the platform convention), with the localized wording
 * kept as the accessible name and in the caption below the control.
 */
const THEME_ICONS: Record<ThemePreference, ReactNode> = {
  system: <IconMonitor aria-hidden="true" />,
  light: <IconSun aria-hidden="true" />,
  dark: <IconMoon aria-hidden="true" />,
};
type PushTone = "ok" | "warn" | "danger" | "neutral";

/** avatars carry one bold monogram; derive it without inventing a new name. */
function initialsFor(member: User): string {
  const source = (member.name?.trim() || member.email).trim();
  return source.length > 0 ? source.charAt(0).toUpperCase() : "?";
}

/**
 * The one and only place the raw invite token exists on the client: transient React
 * state right after `POST /api/users`. It is never written to localStorage, never
 * refetched from the API (the server keeps only the hash) and never re-rendered after
 * the owner dismisses the panel.
 */
interface PendingInvite {
  email: string;
  token: string;
  expiresAt: number;
}

/** Shareable claim link: `/masuk?email=…&invite=…` prefills the claim form. */
function buildInviteLink(email: string, token: string): string {
  const url = new URL("/masuk", window.location.origin);
  url.searchParams.set("email", email);
  url.searchParams.set("invite", token);
  return url.toString();
}

/** Clipboard with a selection fallback for browsers/headless runs without permission. */
async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* permission denied — fall through to the selection fallback */
  }
  try {
    const fallbackInput = document.getElementById("settings-invite-link") as HTMLInputElement | null;
    if (!fallbackInput) return false;
    fallbackInput.focus();
    fallbackInput.select();
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

export default function SettingsPage() {
  const { t } = useTranslation("settings");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();
  const { preference, setPreference } = useTheme();
  const push = usePushState();

  const sessionQuery = useSession();
  const systemsQuery = useSystems();
  const versionQuery = useVersion();
  const updateSettings = useUpdateSettings();
  const signOut = useSignOut();
  const deleteAccount = useDeleteAccount();

  const [optimistic, setOptimistic] = useState<Partial<UserSettings>>({});
  const [testFeedback, setTestFeedback] = useState<PushTestResult | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteConfirmError, setDeleteConfirmError] = useState<string | null>(null);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [addEmail, setAddEmail] = useState("");
  const [addName, setAddName] = useState("");
  const [addErrors, setAddErrors] = useState<{ email?: string; name?: string }>({});
  const [pendingInvite, setPendingInvite] = useState<PendingInvite | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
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

  // Sign-out and account deletion both do a full `location.replace("/masuk")` in their
  // mutation hooks after purging the offline artifacts; no screen-level navigation here.

  useEffect(() => {
    if (!addUser.isSuccess || !addUser.data) return;
    // Copy the one-time token into transient state, then clear the mutation payload so the
    // token does not linger in the React Query cache after the panel is dismissed.
    const { user: createdUser, inviteToken, inviteExpiresAt } = addUser.data;
    setPendingInvite({ email: createdUser.email, token: inviteToken, expiresAt: inviteExpiresAt });
    setInviteCopied(false);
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
    // Loading first: `supported` starts false, so checking it earlier flashes
    // "Unsupported" for a frame on every Settings mount.
    if (push.loading) {
      return { tone: "neutral", label: t("push.badge.checking"), detail: t("push.status.loading") };
    }
    if (push.iosNeedsInstall) {
      return { tone: "warn", label: t("push.badge.install"), detail: t("push.status.install") };
    }
    if (!push.supported) {
      return {
        tone: "neutral",
        label: t("push.badge.unsupported"),
        detail: t("push.status.unsupported"),
      };
    }
    if (push.permission === "denied") {
      return { tone: "danger", label: t("push.badge.blocked"), detail: t("push.status.denied") };
    }
    if (push.subscribed) {
      return { tone: "ok", label: t("push.badge.on"), detail: t("push.status.granted") };
    }
    return { tone: "warn", label: t("push.badge.off"), detail: t("push.status.unsubscribed") };
  }, [push.iosNeedsInstall, push.supported, push.loading, push.permission, push.subscribed, t]);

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

  async function handleCopyInvite() {
    if (!pendingInvite) return;
    const ok = await copyText(buildInviteLink(pendingInvite.email, pendingInvite.token));
    if (ok) {
      setInviteCopied(true);
      toast.success(t("account.users.inviteCopied"));
    } else {
      // Never leave the owner thinking the link is on the clipboard when it is not.
      setInviteCopied(false);
      toast.info(t("account.users.inviteCopyFailed"));
    }
  }

  /** Dismissing the panel is final: the server cannot return the token a second time. */
  function dismissInvite() {
    setPendingInvite(null);
    setInviteCopied(false);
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

  /** Perihal card — version pairs, update status and the manual update check. */
  function renderVersion() {
    if (versionQuery.isPending) {
      return (
        <div className="card">
          <div className="card-body">
            <Skeleton lines={3} />
          </div>
        </div>
      );
    }
    if (versionQuery.isError) {
      return (
        <div className="card">
          <div className="card-body">
            <ErrorState
              error={versionQuery.error}
              onRetry={() => void versionQuery.refetch()}
              title={t("version.error")}
            />
          </div>
        </div>
      );
    }
    const version = versionQuery.data;
    if (!version) {
      return (
        <div className="card">
          <div className="card-body">
            <Skeleton lines={3} />
          </div>
        </div>
      );
    }
    return (
      <div className="card settings-data-card">
        <div className="card-body page-tetapan__stack">
          <p className="page-tetapan__body">{t("version.body")}</p>

          {version.updateAvailable && version.latest !== null ? (
            <Note tone="info" title={t("version.updateAvailable", { version: version.latest })}>
              {t("version.updateHint")}
              {version.releaseUrl ? (
                <div className="page-tetapan__inline-action">
                  <TextLink href={version.releaseUrl}>{t("version.releaseLink")}</TextLink>
                </div>
              ) : null}
            </Note>
          ) : version.latest === null ? (
            <Note tone="inset">
              {t("version.unavailable")}
            </Note>
          ) : (
            <p className="page-tetapan__meta">{t("version.upToDate")}</p>
          )}

          {version.checkedAt !== null ? (
            <p className="page-tetapan__meta">
              {t("version.checkedAt", { when: formatDateTime(version.checkedAt, locale) })}
            </p>
          ) : null}

          <div className="page-tetapan__actions">
            <Button
              variant="secondary"
              loading={versionQuery.isFetching}
              onClick={() => void versionQuery.refetch()}
            >
              {t("version.check")}
            </Button>
          </div>
        </div>

        <div className="list list--divided">
          <div className="pair">
            <span className="pair-label">{t("version.current")}</span>
            <span className="pair-value page-tetapan__mono">{version.current}</span>
          </div>
          {version.latest !== null ? (
            <div className="pair">
              <span className="pair-label">{t("version.latest")}</span>
              <span className="pair-value page-tetapan__mono">{version.latest}</span>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  if (sessionQuery.isPending) {
    return (
      <div className="page page--narrow page-tetapan" data-testid="page-tetapan">
        <PageHead title={t("title")} sub={t("sub")} />
        <div className="card">
          <div className="card-body">
            <Skeleton lines={8} />
          </div>
        </div>
      </div>
    );
  }

  if (sessionQuery.isError) {
    return (
      <div className="page page--narrow page-tetapan" data-testid="page-tetapan">
        <PageHead title={t("title")} sub={t("sub")} />
        <div className="card">
          <div className="card-body">
            <ErrorState
              error={sessionQuery.error}
              onRetry={() => void sessionQuery.refetch()}
              title={t("error")}
            />
          </div>
        </div>
      </div>
    );
  }

  if (!sessionQuery.data?.authenticated) {
    return (
      <div className="page page--narrow page-tetapan" data-testid="page-tetapan">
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
      <div className="page page--narrow page-tetapan" data-testid="page-tetapan">
        <PageHead title={t("title")} sub={t("sub")} />
        <div className="card">
          <div className="card-body">
            <Skeleton lines={8} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page page--narrow page-tetapan" data-testid="page-tetapan">
      <PageHead title={t("title")} sub={t("sub")} />

      {/* ----- Akaun — household members (owner) or own account (member) ----- */}
      {isOwner ? (
        <section
          className="section"
          aria-labelledby="settings-account-title"
          data-testid="settings-users"
        >
          <div className="section-head">
            <h2 className="section-title" id="settings-account-title">
              {t("account.users.title")}
            </h2>
          </div>

          <div className="card settings-card">
            {usersQuery.isPending ? (
              <div className="card-body">
                <Skeleton lines={3} />
              </div>
            ) : usersQuery.isError ? (
              <div className="card-body">
                <ErrorState
                  error={usersQuery.error}
                  onRetry={() => void usersQuery.refetch()}
                  title={t("account.users.title")}
                />
              </div>
            ) : (
              <ul className="list list--divided page-tetapan__users">
                {householdUsers.map((member) => {
                  const label = displayUserName(member);
                  const removing = removingId === member.id;
                  return (
                    <li
                      className="page-tetapan__user"
                      data-testid="settings-user-row"
                      key={member.id}
                    >
                      <div className="settings-account-row">
                        <span
                          className={`avatar ${member.isOwner ? "tone-jade" : "tone-slate"}`}
                          aria-hidden="true"
                        >
                          {initialsFor(member)}
                        </span>
                        <span className="row-text">
                          <span className="row-title">{label}</span>
                          <span className="row-sub">{member.email}</span>
                        </span>
                        <span className="settings-account-trailing">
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
                            <IconButton
                              label={`${t("account.users.remove")} ${label}`}
                              icon={<IconTrash />}
                              data-testid="settings-remove-user"
                              onClick={() => {
                                removeUser.reset();
                                setRemovingId(member.id);
                              }}
                            />
                          )}
                        </span>
                      </div>

                      {member.isOwner || !removing ? null : (
                        <div className="card-body settings-confirm">
                          <p className="page-tetapan__body">
                            {t("account.users.removeConfirm", { name: label })}
                          </p>
                          {removeUserError() ? (
                            <p className="page-tetapan__error" role="alert">
                              {removeUserError()}
                            </p>
                          ) : null}
                          <div className="confirm-actions">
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

            {addUserOpen ? (
              <div className="card-body settings-confirm">
                <h3 className="card-title">{t("account.users.addTitle")}</h3>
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
                  <Note tone="danger">
                    {t("account.users.addFailed")}
                  </Note>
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
                  <Button variant="secondary" onClick={closeAddUser} disabled={addUser.isPending}>
                    {tCommon("actions.cancel")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="page-tetapan__add-row">
                <button
                  type="button"
                  className="row"
                  data-testid="settings-add-user"
                  onClick={openAddUser}
                >
                  <span className="icon-tile icon-tile--sm tone-jade" aria-hidden="true">
                    <IconUserPlus />
                  </span>
                  <span className="row-text">
                    <span className="row-title">{t("account.users.add")}</span>
                    <span className="row-sub">{t("account.users.intro")}</span>
                  </span>
                </button>
              </div>
            )}
          </div>

          {pendingInvite ? (
            <div className="card settings-invite" data-testid="settings-invite">
              <div className="card-body page-tetapan__stack">
                <h3 className="card-title">{t("account.users.inviteTitle")}</h3>
                <p className="page-tetapan__body">
                  {t("account.users.inviteBody", { email: pendingInvite.email })}
                </p>
                <Field
                  label={t("account.users.inviteLinkLabel")}
                  htmlFor="settings-invite-link"
                  hint={t("account.users.inviteExpires", {
                    when: formatDateTime(pendingInvite.expiresAt, locale),
                  })}
                >
                  <Input
                    id="settings-invite-link"
                    data-testid="settings-invite-link"
                    value={buildInviteLink(pendingInvite.email, pendingInvite.token)}
                    readOnly
                    autoComplete="off"
                    spellCheck={false}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </Field>
                <div className="page-tetapan__actions">
                  <Button
                    variant="primary"
                    icon={<IconCopy aria-hidden="true" />}
                    onClick={() => {
                      void handleCopyInvite();
                    }}
                    data-testid="settings-invite-copy"
                  >
                    {inviteCopied
                      ? t("account.users.inviteCopied")
                      : t("account.users.inviteCopy")}
                  </Button>
                  <Button variant="secondary" onClick={dismissInvite}>
                    {tCommon("actions.done")}
                  </Button>
                </div>
                <Note tone="warn" data-testid="settings-invite-once">
                  {t("account.users.inviteShownOnce")}
                </Note>
              </div>
            </div>
          ) : null}

          <p className="page-note">
            <IconInfo aria-hidden="true" />
            <span>{t("account.users.waiting")}</span>
          </p>
        </section>
      ) : (
        <section className="section" aria-labelledby="settings-account-title">
          <div className="section-head">
            <h2 className="section-title" id="settings-account-title">
              {t("account.title")}
            </h2>
          </div>

          <div className="card settings-card">
            <div className="settings-account-row">
              <span className="avatar tone-jade" aria-hidden="true">
                {user ? initialsFor(user) : "?"}
              </span>
              <span className="row-text">
                <span className="row-title">{user ? displayUserName(user) : "—"}</span>
                <span className="row-sub">{user?.email}</span>
              </span>
              <Badge tone="ok" dot>
                {t("account.users.statusActive")}
              </Badge>
            </div>

            <div className="list list--divided">
              <div className="pair">
                <span className="pair-label">{t("account.email")}</span>
                <span className="pair-value">{user?.email}</span>
              </div>
              <div className="pair">
                <span className="pair-label">{t("account.roleLabel")}</span>
                <span className="pair-value">{t("account.users.roleMember")}</span>
              </div>
            </div>
          </div>

          <Note tone="inset">
            {t("account.users.lockedNote")}
          </Note>
        </section>
      )}

      {/* ----- Paparan — theme segmented control (persisted) ----- */}
      <section className="section" aria-labelledby="settings-display-title">
        <div className="section-head">
          <h2 className="section-title" id="settings-display-title">
            {t("theme.title")}
          </h2>
        </div>

        <div className="card">
          <div className="card-body settings-theme-card">
            <Segmented<ThemePreference>
              name="settings-theme"
              label={t("theme.label")}
              value={preference}
              className="settings-theme"
              options={THEME_OPTIONS.map((option) => ({
                value: option,
                label: (
                  <>
                    {THEME_ICONS[option]}
                    <span className="sr-only">{t(`theme.${option}`)}</span>
                  </>
                ),
              }))}
              onChange={handleTheme}
              data-testid="settings-theme"
            />
          </div>
        </div>
      </section>

      {/* ----- Bahasa — instant language switch (persisted) ----- */}
      <section className="section" aria-labelledby="settings-language-title">
        <div className="section-head">
          <h2 className="section-title" id="settings-language-title">
            {t("language.title")}
          </h2>
          <span className="section-meta" lang={locale}>
            {t(`language.${locale}`)}
          </span>
        </div>

        <div className="card">
          <div className="card-body page-tetapan__stack">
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
          </div>
        </div>
      </section>

      {/* ----- Peringatan — push state, test notification, type switches ----- */}
      <section className="section" aria-labelledby="settings-push-title" data-testid="settings-push">
        <div className="section-head">
          <h2 className="section-title" id="settings-push-title">
            {t("push.title")}
          </h2>
        </div>

        <div className="card">
          <div className="card-body page-tetapan__stack">
            <p className="page-tetapan__body">{t("push.body")}</p>

            <div className="settings-push-status">
              <Badge tone={pushStatus.tone} dot>
                {pushStatus.label}
              </Badge>
              <span className="page-tetapan__meta">{pushStatus.detail}</span>
            </div>

            {push.error ? (
              <Note tone="danger">
                {push.error}
              </Note>
            ) : null}
            {push.iosNeedsInstall && !push.error ? (
              <Note tone="inset">{t("push.status.install")}</Note>
            ) : null}
            {testFeedback && testFeedback.sent > 0 ? (
              <Note tone="leaf">
                {t("push.testSent", { total: testFeedback.sent })}
              </Note>
            ) : null}
            {testFeedback && testFeedback.sent === 0 && !push.error ? (
              <Note tone="inset">
                {testFeedback.stale > 0
                  ? t("push.testStale")
                  : testFeedback.registered === 0
                    ? t("push.testNone")
                    : t("push.testFailed")}
              </Note>
            ) : null}

            <div className="page-tetapan__actions">
              {push.supported && !push.subscribed && push.permission !== "denied" && !push.iosNeedsInstall ? (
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
          </div>

          <div className="card-head">
            <div className="card-head-text">
              <h3 className="card-title">{t("push.typesTitle")}</h3>
              <p className="card-sub">{t("push.typesHint")}</p>
            </div>
          </div>

          <div className="list list--divided">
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
        </div>
      </section>

      {/* ----- Sistem — Ponica feature: count + manage link ----- */}
      <section className="section" aria-labelledby="settings-systems-title">
        <div className="section-head">
          <h2 className="section-title" id="settings-systems-title">
            {t("systems.title")}
          </h2>
        </div>

        <div className="card">
          {systemsQuery.isPending ? (
            <div className="card-body">
              <Skeleton lines={1} />
            </div>
          ) : systemsQuery.isError ? (
            <div className="card-body">
              <Note tone="warn">
                {t("systems.error")}
              </Note>
            </div>
          ) : (
            <div className="list">
              <AppLink to="/sistem" className="row">
                <span className="icon-tile icon-tile--sm tone-cyan" aria-hidden="true">
                  <IconSystems />
                </span>
                <span className="row-text">
                  <span className="row-title">{t("systems.manage")}</span>
                  <span className="row-sub">{t("systems.body")}</span>
                </span>
                <IconChevronRight className="row-chevron" aria-hidden="true" />
              </AppLink>
            </div>
          )}
        </div>
      </section>

      {/* ----- Data — destructive account deletion with inline confirm ----- */}
      <section className="section" aria-labelledby="settings-data-title">
        <div className="section-head">
          <h2 className="section-title" id="settings-data-title">
            {t("data.title")}
          </h2>
        </div>

        <div className="card settings-data-card">
          {!deleteOpen ? (
            <div className="list">
              <button
                type="button"
                className="row"
                disabled={deleteAccount.isPending}
                onClick={() => setDeleteOpen(true)}
              >
                <span
                  className="icon-tile icon-tile--sm settings-danger-tile"
                  aria-hidden="true"
                >
                  <IconTrash />
                </span>
                <span className="row-text">
                  <span className="row-title settings-danger-title">{t("data.delete")}</span>
                  <span className="row-sub">{t("data.body")}</span>
                </span>
              </button>
            </div>
          ) : (
            <div className="card-body settings-confirm">
              <Note tone="danger" title={t("data.confirmTitle")}>
                {t("data.confirmBody")}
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
              <div className="confirm-actions">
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
        </div>
      </section>

      {/* ----- Perihal — version, update status, self-hosted note ----- */}
      <section
        className="section"
        aria-labelledby="settings-about-title"
        data-testid="settings-version"
      >
        <div className="section-head">
          <h2 className="section-title" id="settings-about-title">
            {t("version.title")}
          </h2>
        </div>

        {renderVersion()}

        <Note tone="inset" title={t("version.selfHostedTitle")}>
          {t("version.selfHostedBody")}
        </Note>
      </section>

      {/* ----- Log keluar — standalone destructive row at the very bottom ----- */}
      <section
        className="section settings-signout-section"
        aria-labelledby="settings-signout-title"
        data-testid="settings-signout"
      >
        <h2 className="sr-only" id="settings-signout-title">
          {t("signOut.label")}
        </h2>

        <div className="card settings-signout-card">
          {!signOutOpen ? (
            <button
              type="button"
              className="row settings-signout"
              onClick={() => setSignOutOpen(true)}
            >
              <span
                className="icon-tile icon-tile--sm settings-signout-tile"
                aria-hidden="true"
              >
                <IconLogout />
              </span>
              <span className="row-text">
                <span className="row-title settings-signout-title">{t("signOut.label")}</span>
                <span className="row-sub">{t("signOut.body")}</span>
              </span>
            </button>
          ) : (
            <div className="card-body settings-confirm">
              <Note tone="danger" title={t("signOut.title")}>
                {t("signOut.body")}
              </Note>
              <div className="confirm-actions">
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
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
