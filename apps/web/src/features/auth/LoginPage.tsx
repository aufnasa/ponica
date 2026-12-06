/** Masuk — sign in / first-run owner account. Design-system §8.8, frontend contract §12. */
import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { ApiErrorCode, Locale } from "@ponica/shared";
import { signInSchema, signUpSchema } from "@ponica/shared";
import { ApiError } from "@/lib/api";
import { Button, Card, CardBody, Field, Input, Note, PageHead, Segmented } from "@/components/ui";
import { useSession, useSignIn, useSignUp } from "@/lib/hooks";
import { setLocale, useLocale } from "@/lib/i18n";
import { navigateTo } from "@/router";
import "./masuk.css";

type AuthMode = "signin" | "signup";

interface FieldErrors {
  email?: string;
  password?: string;
}

export default function LoginPage() {
  const { t } = useTranslation("auth");
  const locale = useLocale();

  const sessionQuery = useSession();
  const signIn = useSignIn();
  const signUp = useSignUp();

  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const pending = signIn.isPending || signUp.isPending;
  const hasUsers = sessionQuery.data?.hasUsers;

  // Already signed in: go to the dashboard.
  useEffect(() => {
    if (sessionQuery.data?.authenticated) navigateTo("/");
  }, [sessionQuery.data]);

  // First run: no account exists yet, so lead with the owner-account form.
  useEffect(() => {
    if (hasUsers === false) setMode("signup");
  }, [hasUsers]);

  // A successful auth mutation invalidates the session query; move to Hari Ini.
  useEffect(() => {
    if (signIn.isSuccess || signUp.isSuccess) navigateTo("/");
  }, [signIn.isSuccess, signUp.isSuccess]);

  const activeError: unknown = mode === "signin" ? signIn.error : signUp.error;

  const serverError = useMemo(() => {
    if (!activeError) return null;
    const code: ApiErrorCode | null = activeError instanceof ApiError ? activeError.code : null;
    const retryAfter =
      activeError instanceof ApiError ? activeError.retryAfterSeconds : undefined;

    switch (code) {
      case "INVALID_CREDENTIALS":
        return t("errors.invalidCredentials");
      case "SIGNUPS_LOCKED":
        return t("errors.signupsLocked");
      case "EMAIL_TAKEN":
        return t("errors.emailTaken");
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
      default:
        return t("errors.generic");
    }
  }, [activeError, t]);

  function switchMode(next: AuthMode) {
    if (next === mode) return;
    setMode(next);
    setFieldErrors({});
    signIn.reset();
    signUp.reset();
  }

  function clearFieldError(field: keyof FieldErrors) {
    setFieldErrors((previous) => {
      if (previous[field] === undefined) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function reportIssues(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey> }>) {
    const errors: FieldErrors = {};
    for (const issue of issues) {
      const field = issue.path[0];
      if (field === "email") {
        errors.email = email.trim() === "" ? t("errors.emailRequired") : t("errors.emailInvalid");
      } else if (field === "password") {
        errors.password =
          password === "" ? t("errors.passwordRequired") : t("errors.passwordTooShort");
      }
    }
    setFieldErrors(errors);
    if (errors.email) document.getElementById("auth-email")?.focus();
    else if (errors.password) document.getElementById("auth-password")?.focus();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "signup") {
      const parsed = signUpSchema.safeParse({ email: email.trim(), password, locale });
      if (!parsed.success) {
        reportIssues(parsed.error.issues);
        return;
      }
      setFieldErrors({});
      signUp.mutate(parsed.data);
      return;
    }

    const parsed = signInSchema.safeParse({ email: email.trim(), password });
    if (!parsed.success) {
      reportIssues(parsed.error.issues);
      return;
    }
    setFieldErrors({});
    signIn.mutate(parsed.data);
  }

  return (
    <div className="page page-masuk" data-testid="page-masuk">
      <div className="page-masuk__lang">
        <Segmented<Locale>
          name="masuk-language"
          label={t("language.label")}
          value={locale}
          options={[
            { value: "ms", label: t("language.ms") },
            { value: "en", label: t("language.en") },
          ]}
          onChange={(next) => setLocale(next)}
          data-testid="masuk-language"
        />
      </div>

      <PageHead
        title={mode === "signup" ? t("signUp.title") : t("signIn.title")}
        sub={mode === "signup" ? t("signUp.sub") : t("signIn.sub")}
      />

      <div className="page-masuk__mode">
        <Segmented<AuthMode>
          name="auth-mode"
          label={t("mode.label")}
          value={mode}
          options={[
            { value: "signin", label: t("mode.signIn") },
            { value: "signup", label: t("mode.signUp") },
          ]}
          onChange={switchMode}
          data-testid="auth-mode-toggle"
        />
      </div>

      {mode === "signup" ? (
        <Card className="page-masuk__steps">
          <CardBody className="page-masuk__stack">
            <h2 className="page-masuk__steps-title">{t("firstRun.title")}</h2>
            <p className="page-masuk__body">{t("firstRun.intro")}</p>
            <ol className="page-masuk__step-list">
              <li>{t("firstRun.steps.account")}</li>
              <li>{t("firstRun.steps.system")}</li>
              <li>{t("firstRun.steps.succession")}</li>
            </ol>
          </CardBody>
        </Card>
      ) : null}

      {hasUsers === false && mode === "signin" ? (
        <Note tone="info" title={t("firstRun.title")}>
          <p className="page-masuk__body">{t("firstRun.noOwnerYet")}</p>
          <div className="page-masuk__inline-action">
            <Button variant="primary" onClick={() => switchMode("signup")}>
              {t("firstRun.createOwner")}
            </Button>
          </div>
        </Note>
      ) : null}

      <Card>
        <CardBody className="page-masuk__stack">
          <form className="page-masuk__form" onSubmit={handleSubmit} noValidate aria-busy={pending}>
            {serverError ? (
              <Note tone="danger" title={t("errors.title")}>
                {serverError}
              </Note>
            ) : null}

            <Field label={t("fields.email")} htmlFor="auth-email" error={fieldErrors.email}>
              <Input
                id="auth-email"
                data-testid="auth-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                enterKeyHint="next"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  clearFieldError("email");
                }}
                placeholder={t("fields.emailPlaceholder")}
                disabled={pending}
                required
              />
            </Field>

            <Field
              label={t("fields.password")}
              htmlFor="auth-password"
              hint={mode === "signup" ? t("fields.passwordHintSignUp") : t("fields.passwordHintSignIn")}
              error={fieldErrors.password}
            >
              <Input
                id="auth-password"
                data-testid="auth-password"
                type="password"
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                enterKeyHint="go"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  clearFieldError("password");
                }}
                disabled={pending}
                required
              />
            </Field>

            <Button
              type="submit"
              variant="primary"
              block
              loading={pending}
              data-testid="auth-submit"
            >
              {mode === "signup" ? t("actions.signUp") : t("actions.signIn")}
            </Button>
          </form>
        </CardBody>
      </Card>

      <Note tone="inset" title={t("firstRun.selfHostedTitle")}>
          {t("firstRun.selfHostedBody")}
      </Note>
    </div>
  );
}
