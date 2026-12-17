"use client";

import { KeyRound, Link2Off, ShieldCheck } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthScreen, NewPasswordFields, SubmitButton, TextLink } from "@/components/auth/parts";
import { FieldGroup } from "@/components/ui/field";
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

  if (done) return <AuthScreen icon={ShieldCheck} title="Password changed" description="You are signed out on every device. Sign in with the new password." footer={<TextLink href="/sign-in">Sign in</TextLink>} />;
  if (!token) return <AuthScreen icon={Link2Off} title="This link no longer works" description="Links work once, for 1 hour." footer={<TextLink href="/forgot-password">Send a new link</TextLink>} />;
  return (
    <AuthScreen icon={KeyRound} title="Set a new password" description="It signs you out on every device." footer={<TextLink href="/forgot-password">Send a new link</TextLink>}>
      <form onSubmit={submit}>
        <FieldGroup>
          <NewPasswordFields label="New password" value={password} onChange={setPassword} />
          <SubmitButton busy={busy}>Set password</SubmitButton>
        </FieldGroup>
      </form>
    </AuthScreen>
  );
}
