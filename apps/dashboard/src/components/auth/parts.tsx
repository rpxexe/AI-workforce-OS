"use client";

// Pieces shared by the sign-in pages.
import { Mail, MailCheck, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { AuthFooter, AuthPanel } from "@/components/auth/frame";
import { AuthHeader, PasswordInput, PasswordStrength } from "@/components/platform/auth-parts";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { useApi } from "@/lib/api";
import { openFresh, useAuth } from "@/lib/auth-client";
import { nextPath } from "@/lib/session";

/** The minimum the API accepts (identity.ts). */
export const PASSWORD_MIN = 12;

/** One sign-in screen: what it is, the form, and where else to go. */
export function AuthScreen({ icon, title, description, footer, children }: { icon: LucideIcon; title: string; description: ReactNode; footer?: ReactNode; children?: ReactNode }) {
  return (
    <>
      <AuthPanel>
        <div className="flex flex-col gap-6 [@media(max-height:800px)]:gap-5">
          <AuthHeader icon={icon} title={title} description={description} />
          {children}
        </div>
      </AuthPanel>
      {footer && <AuthFooter>{footer}</AuthFooter>}
    </>
  );
}

/** A new password, typed twice. The form cannot be sent while the two differ. */
export function NewPasswordFields({ value, onChange, label = "Password" }: { value: string; onChange: (password: string) => void; label?: string }) {
  const [again, setAgain] = useState("");
  const [left, setLeft] = useState(false);
  const repeat = useRef<HTMLInputElement>(null);
  const differs = again !== value;
  useEffect(() => repeat.current?.setCustomValidity(differs ? "The passwords do not match." : ""), [differs]);
  // Not while it is still being typed.
  const wrong = differs && again !== "" && (left || again.length >= value.length);
  return (
    <>
      <Field>
        <FieldLabel htmlFor="new-password">{label}</FieldLabel>
        <PasswordInput id="new-password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={128} aria-describedby="new-password-hint" value={value} onChange={(e) => onChange(e.target.value)} />
        <PasswordStrength password={value} />
        <FieldDescription id="new-password-hint">At least {PASSWORD_MIN} characters.</FieldDescription>
      </Field>
      <Field data-invalid={wrong || undefined}>
        <FieldLabel htmlFor="repeat-password">Confirm password</FieldLabel>
        <PasswordInput
          ref={repeat}
          id="repeat-password"
          autoComplete="new-password"
          required
          maxLength={128}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? "repeat-password-error" : undefined}
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          onBlur={() => setLeft(true)}
        />
        {wrong && <FieldError id="repeat-password-error">The passwords do not match.</FieldError>}
      </Field>
    </>
  );
}

export function TextLink(props: ComponentProps<typeof Link>) {
  return <Link {...props} className="font-medium text-foreground underline underline-offset-4" />;
}

export function EmailField(props: ComponentProps<typeof InputGroupInput>) {
  return (
    <Field>
      <FieldLabel htmlFor="email">Email</FieldLabel>
      <InputGroup>
        <InputGroupAddon>
          <Mail aria-hidden />
        </InputGroupAddon>
        <InputGroupInput id="email" type="email" autoComplete="username" required placeholder="you@company.com" {...props} />
      </InputGroup>
    </Field>
  );
}

export function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <Button type="submit" size="lg" disabled={busy}>
      {busy && <Spinner />}
      {children}
    </Button>
  );
}

/** The page to open after signing in, from `?next=`, and a query string that carries it to the next sign-in page. */
export function useNext() {
  const next = nextPath(useSearchParams().get("next"));
  return { next, query: next === "/dashboard" ? "" : `?next=${encodeURIComponent(next)}`, verifyUrl: `/verify-email?next=${encodeURIComponent(next)}` };
}

/** Someone already signed in has nothing to do on this page. */
export function useLeaveWhenSignedIn(next: string) {
  const { userId } = useAuth();
  useEffect(() => {
    if (userId) openFresh(next);
  }, [userId, next]);
}

/** "Continue with Google", only when the API has its two settings. */
export function GoogleButton({ next }: { next: string }) {
  const api = useApi();
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let left = false;
    api<{ google: boolean }>("/auth/providers").then((p) => !left && setAvailable(p.google), () => {});
    return () => {
      left = true;
    };
  }, [api]);
  if (!available) return null;
  const go = async () => {
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>("/auth/sign-in/social", { method: "POST", body: { provider: "google", callbackURL: next, errorCallbackURL: "/sign-in" } });
      openFresh(url);
    } catch {
      setBusy(false);
    }
  };
  return (
    <>
      <Button type="button" variant="outline" size="lg" disabled={busy} onClick={go}>
        {busy && <Spinner />}
        Continue with Google
      </Button>
      <FieldSeparator>or</FieldSeparator>
    </>
  );
}

/** After an email was sent: where to look, and how to get another one. */
export function CheckEmail({ email, children, onResend }: { email: string; children: ReactNode; onResend: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const resend = async () => {
    setBusy(true);
    // The toast in useApi says how it went.
    await onResend().catch(() => {});
    setBusy(false);
  };
  return (
    <AuthScreen icon={MailCheck} title="Check your email" description={<>We sent a link to <span className="font-medium text-foreground">{email}</span>.</>} footer={<TextLink href="/sign-in">Back to sign in</TextLink>}>
      <div className="flex flex-col gap-6">
        <p className="text-sm text-pretty">{children} Nothing there? Look in the spam folder.</p>
        <Button variant="outline" size="lg" disabled={busy} onClick={resend}>
          {busy && <Spinner />}
          Send it again
        </Button>
      </div>
    </AuthScreen>
  );
}

/** "Check your email" for a new address that has to be confirmed. */
export function ConfirmEmail({ email, callbackURL }: { email: string; callbackURL: string }) {
  const api = useApi();
  return (
    <CheckEmail email={email} onResend={() => api("/auth/send-verification-email", { method: "POST", body: { email, callbackURL }, toast: "Sent again" })}>
      Open it to confirm your address. It works for 1 hour.
    </CheckEmail>
  );
}
