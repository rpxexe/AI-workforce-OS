"use client";

import { CircleAlert, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthScreen, ConfirmEmail, EmailField, GoogleButton, SubmitButton, TextLink, useLeaveWhenSignedIn, useNext } from "@/components/auth/parts";
import { PasswordInput } from "@/components/platform/auth-parts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { ApiRequestError, useApi } from "@/lib/api";
import { openFresh } from "@/lib/auth-client";

export default function SignInPage() {
  const api = useApi();
  const { next, query, verifyUrl } = useNext();
  // Set when Google sends someone back without signing them in.
  const refused = useSearchParams().get("error");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [error, setError] = useState<string>();
  useLeaveWhenSignedIn(next);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api("/auth/sign-in/email", { method: "POST", body: { email, password, callbackURL: verifyUrl }, toast: false });
      openFresh(next);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "EMAIL_NOT_VERIFIED") return setUnconfirmed(true);
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setPassword("");
      setBusy(false);
    }
  };

  if (unconfirmed) return <ConfirmEmail email={email} callbackURL={verifyUrl} />;
  const problem =
    error ??
    (refused &&
      (refused === "account_not_linked" || refused === "account not linked"
        ? "This email already has an account that was never confirmed. Choose Forgot password to set a password and confirm it."
        : "Google could not sign you in. Try again, or use your email and password."));
  return (
    <AuthScreen icon={LockKeyhole} title="Sign in" description="Use your email and password." footer={<p>No account yet? <TextLink href={`/sign-up${query}`}>Sign up</TextLink></p>}>
      <form onSubmit={submit}>
        <FieldGroup>
          {problem && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden />
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          )}
          <GoogleButton next={next} />
          <EmailField value={email} onChange={(e) => setEmail(e.target.value)} />
          <Field>
            <div className="flex items-center justify-between">
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Link href="/forgot-password" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
                Forgot password
              </Link>
            </div>
            <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <SubmitButton busy={busy}>Sign in</SubmitButton>
        </FieldGroup>
      </form>
    </AuthScreen>
  );
}
