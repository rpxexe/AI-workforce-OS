"use client";

// Phase 19: platform sign-in, step 2: the 6-digit authenticator code, or a recovery code.
import type { PlatformMe } from "@workforce/shared";
import { ArrowLeft, KeyRound, LifeBuoy, ShieldCheck, Smartphone } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AuthHeader, CHALLENGE_KEY, CodeInput, safeNext, Steps } from "@/components/platform/auth-parts";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { clearApiCache, useApi } from "@/lib/api";

const readChallenge = () => {
  try {
    return sessionStorage.getItem(CHALLENGE_KEY);
  } catch {
    return null;
  }
};

export default function PlatformVerifyPage() {
  const api = useApi();
  const router = useRouter();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  // No challenge (opened directly, another tab, storage blocked): start again with the password.
  useEffect(() => {
    if (!readChallenge()) router.replace(`/platform/login${window.location.search}`);
  }, [router]);

  const submit = async (value = code) => {
    const challenge = readChallenge();
    if (!challenge) return router.replace(`/platform/login${window.location.search}`);
    setBusy(true);
    try {
      await api<PlatformMe>("/platform/auth/verify", { method: "POST", body: recovery ? { challenge, recoveryCode: value.trim() } : { challenge, code: value } });
      try {
        sessionStorage.removeItem(CHALLENGE_KEY);
      } catch {
        // nothing stored
      }
      clearApiCache();
      router.replace(safeNext(new URLSearchParams(window.location.search).get("next")));
    } catch {
      setCode("");
      setBusy(false);
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };
  const switchMode = () => {
    setRecovery(!recovery);
    setCode("");
  };

  return (
    <div className="flex flex-col gap-6">
      <Steps steps={["Password", "Authenticator"]} current={1} />
      <AuthHeader
        icon={recovery ? LifeBuoy : Smartphone}
        title={recovery ? "Use a recovery code" : "Enter your code"}
        description={recovery ? "One of the codes you saved when you set up your account. Each works once." : "Open your authenticator app and enter the 6-digit code for Avoxbot Platform."}
      />
      <form onSubmit={onSubmit}>
        <FieldGroup>
          {recovery ? (
            <Field>
              <FieldLabel htmlFor="recovery">Recovery code</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <KeyRound aria-hidden />
                </InputGroupAddon>
                <InputGroupInput id="recovery" autoComplete="off" autoFocus required spellCheck={false} className="font-mono" placeholder="xxxx-xxxx" value={code} onChange={(e) => setCode(e.target.value)} />
              </InputGroup>
            </Field>
          ) : (
            <Field className="items-center">
              <FieldLabel htmlFor="code" className="sr-only">
                Authenticator code
              </FieldLabel>
              <CodeInput id="code" value={code} onChange={setCode} onComplete={(v) => void submit(v)} disabled={busy} center autoFocus />
              <FieldDescription className="text-center">It signs you in as soon as the sixth digit is in.</FieldDescription>
            </Field>
          )}
          <Button type="submit" size="lg" disabled={busy || (!recovery && code.length !== 6) || !code.trim()}>
            {busy ? <Spinner /> : <ShieldCheck aria-hidden />}
            {busy ? "Checking…" : "Sign in"}
          </Button>
          <FieldSeparator>Trouble?</FieldSeparator>
          <Button type="button" variant="outline" onClick={switchMode}>
            {recovery ? <Smartphone aria-hidden /> : <LifeBuoy aria-hidden />}
            {recovery ? "Use the authenticator code" : "Use a recovery code"}
          </Button>
        </FieldGroup>
      </form>
      <Button variant="link" asChild className="h-auto self-start p-0 text-muted-foreground">
        <Link href="/platform/login">
          <ArrowLeft aria-hidden /> Start over
        </Link>
      </Button>
    </div>
  );
}
