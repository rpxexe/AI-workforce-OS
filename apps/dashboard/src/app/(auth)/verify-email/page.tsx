"use client";

// Where the link in a confirmation email ends. The link alone confirms nothing: mail scanners open links too, and someone else
// may have signed up with this address. The password chosen at sign-up completes it.
import { CircleAlert, Link2Off, MailCheck } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthScreen, SubmitButton, TextLink, useLeaveWhenSignedIn, useNext } from "@/components/auth/parts";
import { PasswordInput } from "@/components/platform/auth-parts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { useApi } from "@/lib/api";
import { openFresh } from "@/lib/auth-client";

export default function VerifyEmailPage() {
  const api = useApi();
  const { next, query } = useNext();
  const token = useSearchParams().get("token");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useLeaveWhenSignedIn(next);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api("/auth/confirm-email", { method: "POST", body: { token, password }, toast: false });
      openFresh(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setPassword("");
      setBusy(false);
    }
  };

  if (!token)
    return <AuthScreen icon={Link2Off} title="This link no longer works" description="Sign in with your email and password, and we send you a new one." footer={<TextLink href={`/sign-in${query}`}>Sign in</TextLink>} />;
  return (
    <AuthScreen icon={MailCheck} title="Confirm your email" description="Enter the password you chose when you signed up." footer={<TextLink href="/forgot-password">Forgot password</TextLink>}>
      <form onSubmit={submit}>
        <FieldGroup>
          {error && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Field>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <SubmitButton busy={busy}>Confirm and sign in</SubmitButton>
        </FieldGroup>
      </form>
    </AuthScreen>
  );
}
