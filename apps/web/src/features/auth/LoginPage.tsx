/**
 * Masuk — invite-only sign-in and first-run owner registration. Design-system §8.8.
 *
 * Ponica has no public registration after the first account. The screen therefore has two
 * shapes: first run (no users) registers the owner, and afterwards one calm card walks the
 * visitor through identify → password, or identify → create-password + invite-token for an
 * owner-provisioned account. The card is the shared auth composition (`.auth-screen` >
 * `.auth-card.card` > `.card-body.auth-body`, warm brand row, calm form density, shield
 * privacy footnote); the three-step flow and every contract below stay Ponica's.
 *
 * The owner shares a one-time claim link (`/masuk?email=…&invite=…`). Both parameters only
 * prefill the form — the token is still validated (and consumed) by `set-password`, and it
 * is never persisted client-side.
 */
import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { ApiErrorCode, Locale } from "@ponica/shared";
import {
  identifySchema,
  PASSWORD_MIN_LENGTH,
  setPasswordSchema,
  signInSchema,
  signUpSchema,
} from "@ponica/shared";
import { ApiError } from "@/lib/api";
import { Segmented } from "@/components/ui";
import { BrandMark, BrandWordmark } from "@/components/shell/BrandMark";
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconArrowRight,
  IconCalendar,
  IconEye,
  IconEyeOff,
  IconInfo,
  IconShieldCheck,
  IconSystems,
  IconUserPlus,
} from "@/components/ui/icons";
import { useIdentify, useSession, useSetPassword, useSignIn, useSignUp } from "@/lib/hooks";
import { setLocale, useLocale } from "@/lib/i18n";
import { navigateTo } from "@/router";
import "./masuk.css";

type Step = "email" | "password" | "setup";

interface Identity {
  email: string;
  next: Exclude<Step, "email">;
}

interface FieldErrors {
  email?: string;
  password?: string;
  confirmPassword?: string;
  inviteToken?: string;
}

interface InvitePrefill {
  email: string;
  inviteToken: string;
}

/**
 * Claim links are `/masuk?email=<email>&invite=<token>`. Reading them into form state is
 * the only use: the token is never written to localStorage or sent anywhere but
 * `POST /api/auth/set-password`.
 */
function readInvitePrefill(): InvitePrefill {
  if (typeof window === "undefined") return { email: "", inviteToken: "" };
  try {
    const params = new URLSearchParams(window.location.search);
    return {
      email: (params.get("email") ?? "").trim(),
      inviteToken: (params.get("invite") ?? "").trim(),
    };
  } catch {
    return { email: "", inviteToken: "" };
  }
}

export default function LoginPage() {
  const { t } = useTranslation("auth");
  const locale = useLocale();

  const sessionQuery = useSession();
  const identify = useIdentify();
  const signIn = useSignIn();
  const signUp = useSignUp();
  const setPasswordMutation = useSetPassword();

  const [prefill] = useState<InvitePrefill>(readInvitePrefill);
  const [step, setStep] = useState<Step>("email");
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [email, setEmail] = useState(prefill.email);
  const [inviteToken, setInviteToken] = useState(prefill.inviteToken);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const hasUsers = sessionQuery.data?.hasUsers;
  const firstRun = hasUsers === false;
  const inviteFlow = hasUsers === true;
  const pending =
    identify.isPending || signIn.isPending || signUp.isPending || setPasswordMutation.isPending;

  // Already signed in: go to the dashboard.
  useEffect(() => {
    if (sessionQuery.data?.authenticated) navigateTo("/");
  }, [sessionQuery.data]);

  // Successful auth mutations update the session cache themselves; move to Hari Ini.
  useEffect(() => {
    if (signIn.isSuccess || signUp.isSuccess || setPasswordMutation.isSuccess) navigateTo("/");
  }, [signIn.isSuccess, signUp.isSuccess, setPasswordMutation.isSuccess]);

  // A first-run registration that hits an existing account means this card is stale
  // (another device created the owner): refresh the session and switch to sign-in.
  useEffect(() => {
    if (!signUp.isError || !(signUp.error instanceof ApiError)) return;
    const code = signUp.error.code;
    if (code !== "SIGNUPS_LOCKED" && code !== "EMAIL_TAKEN") return;
    void sessionQuery.refetch();
  }, [signUp.isError, signUp.error, sessionQuery.refetch]);

  // Identify result decides the second step: existing password, or owner-provisioned setup.
  useEffect(() => {
    if (!identify.isSuccess || !identify.data) return;
    const next: Exclude<Step, "email"> =
      identify.data.status === "setup_required" ? "setup" : "password";
    setIdentity({ email: email.trim(), next });
    setStep(next);
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setFieldErrors({});
    // `email` is read from the closure captured when identify resolved; it cannot change
    // while the request is in flight because the field is disabled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identify.isSuccess, identify.data]);

  // Focus the first field of whatever the card is currently asking for.
  useEffect(() => {
    if (hasUsers === undefined) return;
    const timer = window.setTimeout(() => {
      const target =
        firstRun || step === "email"
          ? "auth-email"
          : step === "setup" && inviteToken.trim() === ""
            ? "auth-invite-token"
            : "auth-password";
      document.getElementById(target)?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [hasUsers, firstRun, step, inviteToken]);

  const activeError: unknown = firstRun
    ? signUp.error
    : step === "email"
      ? identify.error
      : step === "password"
        ? signIn.error
        : setPasswordMutation.error;

  const serverError = useMemo(() => {
    if (!activeError) return null;
    const code: ApiErrorCode | null = activeError instanceof ApiError ? activeError.code : null;
    const retryAfter =
      activeError instanceof ApiError ? activeError.retryAfterSeconds : undefined;

    switch (code) {
      case "RATE_LIMITED":
        if (typeof retryAfter === "number" && retryAfter > 0) {
          if (retryAfter >= 60) {
            return t("errors.rateLimitedMinutes", { minutes: Math.ceil(retryAfter / 60) });
          }
          return t("errors.rateLimited", { seconds: retryAfter });
        }
        return t("errors.rateLimitedFallback");
      case "INTERNAL":
        return activeError instanceof ApiError && activeError.status === 0
          ? t("errors.network")
          : t("errors.generic");
      case "NOT_FOUND":
        if (firstRun) return t("errors.generic");
        // On the claim step a 404 means the invite token/email pair is not (or no longer)
        // claimable — never reveal whether the email exists.
        return step === "setup" ? t("errors.inviteInvalid") : t("errors.notRegistered");
      case "FORBIDDEN":
      case "INVALID_INPUT":
        return !firstRun && step === "setup" ? t("errors.inviteInvalid") : t("errors.generic");
      case "EMAIL_TAKEN":
        return firstRun ? t("errors.emailTaken") : t("errors.generic");
      case "SIGNUPS_LOCKED":
        return firstRun ? t("errors.signupsLocked") : t("errors.invalidCredentials");
      case "INVALID_CREDENTIALS":
        return step === "password" ? t("errors.invalidCredentials") : t("errors.notRegistered");
      default:
        return t("errors.generic");
    }
  }, [activeError, firstRun, step, t]);

  function clearFieldError(field: keyof FieldErrors) {
    setFieldErrors((previous) => {
      if (previous[field] === undefined) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function focusFirstError(errors: FieldErrors) {
    if (errors.email) document.getElementById("auth-email")?.focus();
    else if (errors.inviteToken) document.getElementById("auth-invite-token")?.focus();
    else if (errors.password) document.getElementById("auth-password")?.focus();
    else if (errors.confirmPassword) document.getElementById("auth-confirm-password")?.focus();
  }

  function emailFieldError(): string {
    return email.trim() === "" ? t("errors.emailRequired") : t("errors.emailInvalid");
  }

  function backToEmail() {
    setStep("email");
    setIdentity(null);
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setFieldErrors({});
    identify.reset();
    signIn.reset();
    setPasswordMutation.reset();
  }

  function submitIdentify() {
    const parsed = identifySchema.safeParse({ email: email.trim() });
    if (!parsed.success) {
      const errors: FieldErrors = { email: emailFieldError() };
      setFieldErrors(errors);
      focusFirstError(errors);
      return;
    }
    setFieldErrors({});
    identify.mutate(parsed.data);
  }

  function submitPassword(current: Identity) {
    const parsed = signInSchema.safeParse({ email: current.email, password });
    if (!parsed.success) {
      const errors: FieldErrors = { password: t("errors.passwordRequired") };
      setFieldErrors(errors);
      focusFirstError(errors);
      return;
    }
    setFieldErrors({});
    signIn.mutate(parsed.data);
  }

  function submitSetup(current: Identity) {
    const errors: FieldErrors = {};
    const token = inviteToken.trim();
    if (token === "") errors.inviteToken = t("errors.inviteTokenRequired");
    else if (token.length < 16) errors.inviteToken = t("errors.inviteTokenInvalid");
    if (password.length < PASSWORD_MIN_LENGTH) {
      errors.password =
        password === "" ? t("errors.passwordRequired") : t("errors.passwordTooShort");
    }
    if (confirmPassword === "") errors.confirmPassword = t("errors.confirmRequired");
    else if (confirmPassword !== password) {
      errors.confirmPassword = t("errors.passwordMismatch");
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      focusFirstError(errors);
      return;
    }

    const parsed = setPasswordSchema.safeParse({ email: current.email, password, inviteToken: token });
    if (!parsed.success) {
      const errorsFromSchema: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "inviteToken") {
          errorsFromSchema.inviteToken =
            token === "" ? t("errors.inviteTokenRequired") : t("errors.inviteTokenInvalid");
        } else if (field === "password") {
          errorsFromSchema.password = t("errors.passwordTooShort");
        } else if (field === "email") {
          errorsFromSchema.email = emailFieldError();
        }
      }
      if (Object.keys(errorsFromSchema).length === 0) {
        errorsFromSchema.inviteToken = t("errors.inviteTokenRequired");
      }
      setFieldErrors(errorsFromSchema);
      focusFirstError(errorsFromSchema);
      return;
    }
    setFieldErrors({});
    setPasswordMutation.mutate(parsed.data);
  }

  function submitOwnerSignup() {
    const errors: FieldErrors = {};
    if (confirmPassword === "") errors.confirmPassword = t("errors.confirmRequired");
    else if (confirmPassword !== password) {
      errors.confirmPassword = t("errors.passwordMismatch");
    }

    const parsed = signUpSchema.safeParse({ email: email.trim(), password, locale });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "email") errors.email = emailFieldError();
        else if (field === "password") {
          errors.password =
            password === "" ? t("errors.passwordRequired") : t("errors.passwordTooShort");
        }
      }
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      focusFirstError(errors);
      return;
    }
    if (!parsed.success) return;
    setFieldErrors({});
    signUp.mutate(parsed.data);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (firstRun) {
      submitOwnerSignup();
      return;
    }
    if (step === "email") {
      submitIdentify();
      return;
    }
    if (!identity) {
      backToEmail();
      return;
    }
    if (step === "password") submitPassword(identity);
    else submitSetup(identity);
  }

  const title = firstRun
    ? t("signUp.title")
    : hasUsers === undefined
      ? t("loading.title")
      : step === "email"
        ? t("signIn.title")
        : step === "setup"
          ? t("setup.title")
          : t("greeting.plain");

  const subtitle = firstRun
    ? t("signUp.sub")
    : hasUsers === undefined
      ? t("loading.sub")
      : step === "email"
        ? t("signIn.sub")
        : step === "setup"
          ? t("setup.sub")
          : t("greeting.sub");

  const passwordHint =
    inviteFlow && step === "password" ? undefined : t("fields.passwordHintSignUp");

  const submitLabel = firstRun
    ? t("actions.signUp")
    : step === "email"
      ? t("actions.continue")
      : step === "setup"
        ? t("setup.submit")
        : t("actions.signIn");
  const submitPendingLabel = firstRun
    ? t("actions.creating")
    : step === "email"
      ? t("actions.continuing")
      : step === "setup"
        ? t("setup.saving")
        : t("actions.signingIn");
  const submitIcon = firstRun ? <IconUserPlus size={18} /> : <IconArrowRight size={18} />;

  return (
    <div className="auth-screen page-masuk" data-testid="page-masuk">
      {/*
        `section`, not `main`: the shell already renders `<main id="main">` around this route,
        and a document must only have one main landmark. The class contract is unchanged.
      */}
      <section className="auth-card card" aria-labelledby="auth-title">
        <div className="card-body auth-body">
          <header className="auth-head">
            <div className="auth-brand-row">
              <span className="auth-brand">
                <BrandMark />
                <BrandWordmark className="auth-brand-word" />
              </span>
              <div className="auth-lang">
                <Segmented<Locale>
                  name="masuk-language"
                  label={t("language.label")}
                  value={locale}
                  options={[
                    { value: "ms", label: t("language.msShort") },
                    { value: "en", label: t("language.enShort") },
                  ]}
                  onChange={(next) => setLocale(next, { syncServer: false })}
                  data-testid="masuk-language"
                />
              </div>
            </div>

            <h1 className="page-title auth-title" id="auth-title">
              {title}
            </h1>
            <p className="page-sub">{subtitle}</p>
          </header>

          {firstRun ? (
            <ul className="auth-steps" aria-label={t("firstRun.title")}>
              <li>
                <span className="icon-tile icon-tile--sm tone-jade" aria-hidden="true">
                  <IconUserPlus size={16} />
                </span>
                <span>{t("firstRun.steps.account")}</span>
              </li>
              <li>
                <span className="icon-tile icon-tile--sm tone-blue" aria-hidden="true">
                  <IconSystems size={16} />
                </span>
                <span>{t("firstRun.steps.system")}</span>
              </li>
              <li>
                <span className="icon-tile icon-tile--sm tone-amber" aria-hidden="true">
                  <IconCalendar size={16} />
                </span>
                <span>{t("firstRun.steps.succession")}</span>
              </li>
            </ul>
          ) : null}

          {inviteFlow && identity ? (
            <div
              className="auth-identity"
              role="group"
              aria-label={t("identity.label")}
              data-testid="auth-identity"
            >
              <div className="auth-identity-main">
                <span className="auth-identity-label">{t("identity.label")}</span>
                <span className="auth-identity-email">{identity.email}</span>
              </div>
              <button
                type="button"
                className="text-link auth-switch"
                onClick={backToEmail}
                disabled={pending}
                data-testid="auth-back"
              >
                <IconArrowLeft aria-hidden="true" />
                {t("identity.changeEmail")}
              </button>
            </div>
          ) : null}

          {serverError ? (
            <div className="note note--danger auth-notice" role="alert">
              <IconAlertTriangle className="note-icon" aria-hidden="true" />
              <p className="note-text">{serverError}</p>
            </div>
          ) : null}

          {hasUsers === undefined ? (
            <div className="auth-splash-skeleton" aria-hidden="true">
              <span className="auth-splash-line auth-splash-line--title" />
              <span className="auth-splash-line" />
              <span className="auth-splash-line auth-splash-line--short" />
            </div>
          ) : (
            <form className="auth-fields" onSubmit={handleSubmit} noValidate aria-busy={pending}>
              {firstRun || step === "email" ? (
                <div className="field">
                  <label className="field-label" htmlFor="auth-email">
                    {t("fields.email")}
                  </label>
                  <input
                    id="auth-email"
                    data-testid="auth-email"
                    className="input"
                    type="email"
                    name="email"
                    inputMode="email"
                    autoComplete="username"
                    enterKeyHint={firstRun ? "next" : "go"}
                    autoCapitalize="none"
                    spellCheck={false}
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      clearFieldError("email");
                    }}
                    placeholder={t("fields.emailPlaceholder")}
                    aria-invalid={fieldErrors.email ? true : undefined}
                    aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
                    disabled={pending}
                    required
                  />
                  {fieldErrors.email ? (
                    <p className="field-error" id="auth-email-error" role="alert">
                      <IconAlertTriangle aria-hidden="true" />
                      {fieldErrors.email}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {!firstRun && step === "setup" ? (
                <div className="field">
                  <label className="field-label" htmlFor="auth-invite-token">
                    {t("fields.inviteToken")}
                  </label>
                  <input
                    id="auth-invite-token"
                    data-testid="auth-invite-token"
                    className="input"
                    type="text"
                    name="invite-token"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={inviteToken}
                    placeholder={t("fields.inviteTokenPlaceholder")}
                    aria-invalid={fieldErrors.inviteToken ? true : undefined}
                    aria-describedby={
                      [
                        "auth-invite-token-hint",
                        fieldErrors.inviteToken ? "auth-invite-token-error" : null,
                      ]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                    onChange={(event) => {
                      setInviteToken(event.target.value);
                      clearFieldError("inviteToken");
                    }}
                    disabled={pending}
                    required
                  />
                  <p className="field-hint" id="auth-invite-token-hint">
                    {t("fields.inviteTokenHint")}
                  </p>
                  {fieldErrors.inviteToken ? (
                    <p className="field-error" id="auth-invite-token-error" role="alert">
                      <IconAlertTriangle aria-hidden="true" />
                      {fieldErrors.inviteToken}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {firstRun || step === "password" || step === "setup" ? (
                <div className="field">
                  <label className="field-label" htmlFor="auth-password">
                    {t("fields.password")}
                  </label>
                  <div className="auth-password">
                    <input
                      id="auth-password"
                      data-testid="auth-password"
                      className="input"
                      type={showPassword ? "text" : "password"}
                      name="password"
                      autoComplete={
                        inviteFlow && step === "password" ? "current-password" : "new-password"
                      }
                      enterKeyHint={firstRun || step === "setup" ? "next" : "go"}
                      value={password}
                      aria-invalid={fieldErrors.password ? true : undefined}
                      aria-describedby={
                        [
                          passwordHint ? "auth-password-hint" : null,
                          fieldErrors.password ? "auth-password-error" : null,
                        ]
                          .filter(Boolean)
                          .join(" ") || undefined
                      }
                      onChange={(event) => {
                        setPassword(event.target.value);
                        clearFieldError("password");
                        if (firstRun || step === "setup") clearFieldError("confirmPassword");
                      }}
                      disabled={pending}
                      required
                    />
                    <button
                      type="button"
                      className="icon-btn auth-reveal"
                      aria-label={
                        showPassword ? t("a11y.hidePassword") : t("a11y.showPassword")
                      }
                      aria-pressed={showPassword}
                      onClick={() => setShowPassword((previous) => !previous)}
                      disabled={pending}
                      data-testid="auth-reveal-password"
                    >
                      {showPassword ? (
                        <IconEyeOff aria-hidden="true" />
                      ) : (
                        <IconEye aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {passwordHint ? (
                    <p className="field-hint" id="auth-password-hint">
                      {passwordHint}
                    </p>
                  ) : null}
                  {fieldErrors.password ? (
                    <p className="field-error" id="auth-password-error" role="alert">
                      <IconAlertTriangle aria-hidden="true" />
                      {fieldErrors.password}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {firstRun || step === "setup" ? (
                <div className="field">
                  <label className="field-label" htmlFor="auth-confirm-password">
                    {t("fields.confirmPassword")}
                  </label>
                  <div className="auth-password">
                    <input
                      id="auth-confirm-password"
                      data-testid="auth-confirm-password"
                      className="input"
                      type={showConfirmPassword ? "text" : "password"}
                      name="confirm-password"
                      autoComplete="new-password"
                      enterKeyHint="done"
                      value={confirmPassword}
                      aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                      aria-describedby={
                        fieldErrors.confirmPassword ? "auth-confirm-password-error" : undefined
                      }
                      onChange={(event) => {
                        setConfirmPassword(event.target.value);
                        clearFieldError("confirmPassword");
                      }}
                      disabled={pending}
                      required
                    />
                    <button
                      type="button"
                      className="icon-btn auth-reveal"
                      aria-label={
                        showConfirmPassword
                          ? t("a11y.hidePassword")
                          : t("a11y.showPassword")
                      }
                      aria-pressed={showConfirmPassword}
                      onClick={() => setShowConfirmPassword((previous) => !previous)}
                      disabled={pending}
                      data-testid="auth-reveal-confirm"
                    >
                      {showConfirmPassword ? (
                        <IconEyeOff aria-hidden="true" />
                      ) : (
                        <IconEye aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {fieldErrors.confirmPassword ? (
                    <p className="field-error" id="auth-confirm-password-error" role="alert">
                      <IconAlertTriangle aria-hidden="true" />
                      {fieldErrors.confirmPassword}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="auth-actions">
                <button
                  type="submit"
                  className="btn btn--primary btn--lg btn--block"
                  disabled={pending}
                  aria-busy={pending || undefined}
                  data-testid="auth-submit"
                >
                  {pending ? <span className="auth-spin" aria-hidden="true" /> : submitIcon}
                  {pending ? submitPendingLabel : submitLabel}
                </button>
                <p className="auth-privacy">
                  <IconShieldCheck aria-hidden="true" />
                  {t("firstRun.selfHostedBody")}
                </p>
              </div>
            </form>
          )}

          {inviteFlow && step === "email" ? (
            <div className="note note--inset auth-notice">
              <IconInfo className="note-icon" aria-hidden="true" />
              <p className="note-text">{t("identity.hint")}</p>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
