"use client";

// Phase 19: a one-time enrollment link (invitation, first admin from the CLI, or a 2FA reset): add the authenticator, set a
// password, prove a code, then save the recovery codes, shown once.
import type { PlatformEnrollmentStart } from "@workforce/shared";
import { Copy, KeyRound, ShieldCheck } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ErrorState, LoadingState } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { clearApiCache, useApi } from "@/lib/api";

export default function PlatformEnrollPage() {
  const api = useApi();
  const { token } = useParams<{ token: string }>();
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  useEffect(() => {
    api<{ email: string }>(
      `/platform/auth/enroll/${encodeURIComponent(token)}`,
    ).then(
      (i) => setEmail(i.email),
      (err: Error) => setError(err.message),
    );
  }, [api, token]);

  if (error) return <ErrorState message={error} />;
  if (codes) return <RecoveryCodes codes={codes} />;
  if (!email) return <LoadingState rows={3} />;
  return <EnrollForm email={email} token={token} onDone={setCodes} />;
}

function EnrollForm({
  email,
  token,
  onDone,
}: {
  email: string;
  token: string;
  onDone: (codes: string[]) => void;
}) {
  const api = useApi();
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [info, setInfo] = useState<PlatformEnrollmentStart | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const mismatch = repeat.length > 0 && repeat !== password;
  const path = `/platform/auth/enroll/${encodeURIComponent(token)}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mismatch) return;
    setBusy(true);
    try {
      // First the password (the server answers with the authenticator key), then a code from the app.
      if (!info)
        setInfo(
          await api<PlatformEnrollmentStart>(`${path}/start`, {
            method: "POST",
            body: { password },
          }),
        );
      else
        onDone(
          (
            await api<{ recoveryCodes: string[] }>(`${path}/finish`, {
              method: "POST",
              body: { code },
            })
          ).recoveryCodes,
        );
    } catch {
      setCode("");
    }
    setBusy(false);
  };

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Set up your platform account</CardTitle>
        <CardDescription>{email}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="password">1. Choose a password</FieldLabel>
              <Input
                id="password"
                disabled={info !== null}
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <FieldDescription>At least 12 characters.</FieldDescription>
            </Field>
            <Field data-invalid={mismatch || undefined}>
              <FieldLabel htmlFor="repeat">Repeat the password</FieldLabel>
              <Input
                id="repeat"
                disabled={info !== null}
                type="password"
                autoComplete="new-password"
                required
                aria-invalid={mismatch}
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
              />
              {mismatch && (
                <FieldError>The passwords are different.</FieldError>
              )}
            </Field>
            {info && (
              <>
                <Field>
                  <FieldLabel>
                    2. Scan this code with your authenticator app
                  </FieldLabel>
                  {/* Black on white in both themes: scanners need the contrast. */}
                  {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL from the API, nothing to optimize */}
                  <img
                    src={info.qrDataUrl}
                    width={176}
                    height={176}
                    alt="Authenticator setup QR code"
                    className="self-center rounded-md border"
                  />
                  <FieldDescription>
                    In Google Authenticator, Microsoft Authenticator, Authy or
                    1Password, add an account and scan the code. Can&apos;t
                    scan? Enter this setup key instead (time-based), or on a
                    phone{" "}
                    <a
                      href={info.otpauthUri}
                      className="underline underline-offset-4"
                    >
                      open it in the app
                    </a>
                    :
                  </FieldDescription>
                  <code className="rounded-md border bg-muted px-3 py-2 font-mono text-sm break-all select-all">
                    {info.secret.match(/.{1,4}/g)?.join(" ")}
                  </code>
                </Field>
                <Field>
                  <FieldLabel htmlFor="code">
                    3. Enter the 6-digit code the app shows
                  </FieldLabel>
                  <Input
                    id="code"
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </Field>
              </>
            )}
            <Button type="submit" disabled={busy || mismatch}>
              {busy ? <Spinner /> : <ShieldCheck aria-hidden />}{" "}
              {info ? "Finish setup" : "Continue"}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const router = useRouter();
  const copy = () =>
    navigator.clipboard
      .writeText(codes.join("\n"))
      .then(() => toast.success("Recovery codes copied"));
  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Save your recovery codes</CardTitle>
        <CardDescription>
          Each one signs you in once if you lose your authenticator. They are
          shown only now.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul
          className="grid grid-cols-2 gap-2 rounded-md border bg-muted p-3 font-mono text-sm"
          aria-label="Recovery codes"
        >
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <Alert>
          <KeyRound aria-hidden />
          <AlertTitle>Keep them somewhere safe</AlertTitle>
          <AlertDescription>
            A password manager works. If you lose both the app and these codes,
            another platform admin must reset your two-factor authentication.
          </AlertDescription>
        </Alert>
      </CardContent>
      <CardFooter className="justify-between gap-2">
        <Button variant="outline" onClick={copy}>
          <Copy aria-hidden /> Copy
        </Button>
        <Button
          onClick={() => {
            clearApiCache();
            router.replace("/platform");
          }}
        >
          I saved them
        </Button>
      </CardFooter>
    </Card>
  );
}
