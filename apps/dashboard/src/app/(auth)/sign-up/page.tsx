"use client";

import { useState, type FormEvent } from "react";
import { AuthScreen, ConfirmEmail, EmailField, GoogleButton, NewPasswordFields, SubmitButton, TextLink, useLeaveWhenSignedIn, useNext } from "@/components/auth/parts";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApi } from "@/lib/api";

export default function SignUpPage() {
  const api = useApi();
  const { next, query, verifyUrl } = useNext();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  useLeaveWhenSignedIn(next);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      // The answer is the same when the address already has an account; that person gets an email saying so.
      await api("/auth/sign-up/email", { method: "POST", body: { name: name.trim(), email, password, callbackURL: verifyUrl } });
      setSent(true);
    } catch {
      setBusy(false);
    }
  };

  if (sent) return <ConfirmEmail email={email} callbackURL={verifyUrl} />;
  return (
    <AuthScreen title="Create your account" footer={<p>Already have an account? <TextLink href={`/sign-in${query}`}>Sign in</TextLink></p>}>
      <form onSubmit={submit}>
        <FieldGroup>
          <GoogleButton next={next} />
          <Field>
            <FieldLabel htmlFor="name">Name</FieldLabel>
            <Input id="name" autoComplete="name" required maxLength={80} pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <EmailField value={email} onChange={(e) => setEmail(e.target.value)} />
          <NewPasswordFields value={password} onChange={setPassword} />
          <SubmitButton busy={busy}>Create account</SubmitButton>
        </FieldGroup>
      </form>
    </AuthScreen>
  );
}
