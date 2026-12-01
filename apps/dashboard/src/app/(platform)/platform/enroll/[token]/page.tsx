"use client";

// Phase 19: a one-time enrollment link (invitation, first admin from the CLI, or a 2FA reset): add the authenticator, set a
// password, scan the QR code or copy the key, prove a code, then save the recovery codes, shown once.
import type { PlatformEnrollmentStart } from "@workforce/shared";
import { ArrowRight, Copy, KeyRound, LinkIcon, LockKeyhole, QrCode, ShieldCheck, UserRoundCheck } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { AuthHeader, CodeInput, PasswordInput, PasswordStrength, RecoveryCodes, Steps } from "@/components/platform/auth-parts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { clearApiCache, useApi } from "@/lib/api";

const STEPS = ["Password", "Authenticator", "Recovery codes"];

export default function PlatformEnrollPage() {
  const api = useApi();
  const { token } = useParams<{ token: string }>();
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  useEffect(() => {
    api<{ email: string }>(`/platform/auth/enroll/${encodeURIComponent(token)}`).then(
      (i) => setEmail(i.email),
      (err: Error) => setError(err.message),
    );
  }, [api, token]);

  if (error)
    return (
      <div className="flex flex-col gap-6">
        <AuthHeader icon={LinkIcon} title="This link does not work" description="Setup links work once and expire after 24 hours." />
        <Alert variant="destructive">
          <LinkIcon aria-hidden />
          <AlertTitle>{error}</AlertTitle>
          <AlertDescription>Ask a platform admin for a new link from Platform › Admins.</AlertDescription>
        </Alert>
      </div>
    );
  if (codes) return <SavedCodes codes={codes} />;
  if (!email)
    return (
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading your setup link">
        <Skeleton className="h-5 w-full" />
        <Skeleton className="size-10 rounded-lg" />
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    );
  return <EnrollForm email={email} token={token} onDone={setCodes} />;
}

function EnrollForm({ email, token, onDone }: { email: string; token: string; onDone: (codes: string[]) => void }) {
  const api = useApi();
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [info, setInfo] = useState<PlatformEnrollmentStart | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const mismatch = repeat.length > 0 && repeat !== password;
  const path = `/platform/auth/enroll/${encodeURIComponent(token)}`;

  const submit = async (e?: FormEvent, value = code) => {
    e?.preventDefault();
    if (mismatch) return;
    setBusy(true);
    try {
      // First the password (the server answers with the authenticator key), then a code from the app.
      if (!info) setInfo(await api<PlatformEnrollmentStart>(`${path}/start`, { method: "POST", body: { password } }));
      else onDone((await api<{ recoveryCodes: string[] }>(`${path}/finish`, { method: "POST", body: { code: value } })).recoveryCodes);
    } catch {
      setCode("");
    }
    setBusy(false);
  };

  return (
    <div className="flex flex-col gap-6 [@media(max-height:800px)]:gap-4">
      <Steps steps={STEPS} current={info ? 1 : 0} />
      {!info ? (
        <>
          <AuthHeader icon={UserRoundCheck} title="Set up your platform account" description={<>You were invited as <span className="font-medium text-foreground">{email}</span>. Start with a password.</>} />
          <form onSubmit={submit}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="password">Password</FieldLabel>
                <PasswordInput id="password" icon={LockKeyhole} autoComplete="new-password" autoFocus minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} />
                <PasswordStrength password={password} />
                <FieldDescription>At least 12 characters. A short sentence works well.</FieldDescription>
              </Field>
              <Field data-invalid={mismatch || undefined}>
                <FieldLabel htmlFor="repeat">Repeat the password</FieldLabel>
                <PasswordInput id="repeat" icon={LockKeyhole} autoComplete="new-password" required aria-invalid={mismatch} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
                {mismatch && <FieldError>The passwords are different.</FieldError>}
              </Field>
              <Button type="submit" size="lg" disabled={busy || mismatch || password.length < 12 || repeat !== password}>
                {busy ? <Spinner /> : null}
                Continue
                {!busy && <ArrowRight aria-hidden />}
              </Button>
            </FieldGroup>
          </form>
        </>
      ) : (
        <>
          <AuthHeader icon={QrCode} title="Add your authenticator" description="Scan the code with Google Authenticator, Authy or 1Password, then enter the code it shows." />
          <form onSubmit={submit}>
            <FieldGroup className="gap-5 [@media(max-height:800px)]:gap-4">
              {/* QR beside the setup key (stacked on phones), so the whole step fits a laptop screen without scrolling. */}
              <div className="flex flex-col items-center gap-3 rounded-lg border bg-muted/40 p-2 sm:flex-row">
                {/* Black on white in both themes: scanners need the contrast. */}
                {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL from the API, nothing to optimize */}
                <img src={info.qrDataUrl} width={150} height={150} alt="Authenticator setup QR code" className="size-[150px] shrink-0 bg-white" />
                <Field className="min-w-0 flex-1 gap-2">
                  <FieldLabel htmlFor="setup-key" className="text-xs text-muted-foreground">
                    Can&apos;t scan? Enter this setup key (time-based)
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <KeyRound aria-hidden />
                    </InputGroupAddon>
                    <InputGroupInput id="setup-key" readOnly className="font-mono text-xs" value={info.secret.match(/.{1,4}/g)?.join(" ") ?? info.secret} onFocus={(e) => e.target.select()} />
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton size="icon-xs" aria-label="Copy the setup key" onClick={() => navigator.clipboard.writeText(info.secret).then(() => toast.success("Setup key copied"))}>
                        <Copy aria-hidden />
                      </InputGroupButton>
                    </InputGroupAddon>
                  </InputGroup>
                  <FieldDescription className="text-xs">
                    On this phone?{" "}
                    <a href={info.otpauthUri} className="underline underline-offset-4">
                      Open it in the app
                    </a>
                    .
                  </FieldDescription>
                </Field>
              </div>
              <Field className="items-center">
                <FieldLabel htmlFor="code">Enter the 6-digit code</FieldLabel>
                <CodeInput id="code" value={code} onChange={setCode} onComplete={(v) => void submit(undefined, v)} disabled={busy} center autoFocus />
              </Field>
              <Button type="submit" size="lg" disabled={busy || code.length !== 6}>
                {busy ? <Spinner /> : <ShieldCheck aria-hidden />}
                {busy ? "Checking…" : "Finish setup"}
              </Button>
            </FieldGroup>
          </form>
        </>
      )}
    </div>
  );
}

function SavedCodes({ codes }: { codes: string[] }) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-6">
      <Steps steps={STEPS} current={2} />
      <AuthHeader icon={KeyRound} title="Save your recovery codes" description="For when you lose your authenticator. Keep them away from your phone." />
      <RecoveryCodes
        codes={codes}
        doneLabel="Continue to the platform"
        onDone={() => {
          clearApiCache();
          router.replace("/platform");
        }}
      />
    </div>
  );
}
