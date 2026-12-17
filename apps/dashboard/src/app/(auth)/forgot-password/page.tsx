"use client";

import { KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { AuthScreen, CheckEmail, EmailField, SubmitButton, TextLink } from "@/components/auth/parts";
import { FieldGroup } from "@/components/ui/field";
import { useApi } from "@/lib/api";

export default function ForgotPasswordPage() {
  const api = useApi();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const send = (toast?: string) => api("/auth/request-password-reset", { method: "POST", body: { email, redirectTo: "/reset-password" }, toast });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await send();
      setSent(true);
    } catch {
      setBusy(false);
    }
  };

  if (sent)
    return (
      <CheckEmail email={email} onResend={() => send("Sent again")}>
        If this address has an account, open the link to set a new password. It works for 1 hour.
      </CheckEmail>
    );
  return (
    <AuthScreen icon={KeyRound} title="Forgot password" description="We send you a link to set a new one." footer={<TextLink href="/sign-in">Back to sign in</TextLink>}>
      <form onSubmit={submit}>
        <FieldGroup>
          <EmailField value={email} onChange={(e) => setEmail(e.target.value)} />
          <SubmitButton busy={busy}>Send link</SubmitButton>
        </FieldGroup>
      </form>
    </AuthScreen>
  );
}
