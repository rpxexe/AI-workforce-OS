"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthCard, PASSWORD_MIN, SubmitButton, TextLink } from "@/components/auth/parts";
import { PasswordInput, PasswordStrength } from "@/components/platform/auth-parts";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { useApi } from "@/lib/api";

export default function ResetPasswordPage() {
  const api = useApi();
  const token = useSearchParams().get("token");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/auth/reset-password", { method: "POST", body: { token, newPassword: password } });
      setDone(true);
    } catch {
      setBusy(false);
    }
  };

  if (done) return <AuthCard title="Password changed" description="You are signed out on every device. Sign in with the new password." footer={<TextLink href="/sign-in">Sign in</TextLink>} />;
  if (!token) return <AuthCard title="This link no longer works" description="Links work once, for 1 hour." footer={<TextLink href="/forgot-password">Send a new link</TextLink>} />;
  return (
    <AuthCard title="Set a new password" footer={<TextLink href="/forgot-password">Send a new link</TextLink>}>
      <form onSubmit={submit}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="password">New password</FieldLabel>
            <PasswordInput id="password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
            <PasswordStrength password={password} />
            <FieldDescription>At least {PASSWORD_MIN} characters. You are signed out on every device.</FieldDescription>
          </Field>
          <SubmitButton busy={busy}>Set password</SubmitButton>
        </FieldGroup>
      </form>
    </AuthCard>
  );
}
