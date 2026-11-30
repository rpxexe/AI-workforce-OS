"use client";

// Phase 19: platform admins' sign-in: email, password and the authenticator code (or a recovery code). Not Clerk.
import type { PlatformMe } from "@workforce/shared";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { clearApiCache, useApi } from "@/lib/api";

export default function PlatformSignInPage() {
  const api = useApi();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      // Two steps on the API (password -> challenge -> code); one form here until the Phase 19 pages are split.
      const { challenge } = await api<{ challenge: string }>("/platform/auth/login", { method: "POST", body: { email, password } });
      const digits = code.replace(/\s/g, "");
      await api<PlatformMe>("/platform/auth/verify", { method: "POST", body: /^\d{6}$/.test(digits) ? { challenge, code: digits } : { challenge, recoveryCode: code } });
      clearApiCache();
      router.replace("/platform");
    } catch {
      setCode("");
      setBusy(false);
    }
  };

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Platform sign-in</CardTitle>
        <CardDescription>For the team that operates the platform. Organization accounts do not work here.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="code">Authenticator code</FieldLabel>
              <Input id="code" autoComplete="one-time-code" inputMode="text" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
              <FieldDescription>The 6-digit code from your authenticator app, or one of your recovery codes.</FieldDescription>
            </Field>
            <Button type="submit" disabled={busy}>
              {busy && <Spinner />} Sign in
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
