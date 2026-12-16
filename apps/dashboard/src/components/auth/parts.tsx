"use client";

// Pieces shared by the sign-in pages.
import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useApi } from "@/lib/api";
import { openFresh, useAuth } from "@/lib/auth-client";
import { nextPath } from "@/lib/session";

/** The minimum the API accepts (identity.ts). */
export const PASSWORD_MIN = 12;

export function AuthCard({ title, description, footer, children }: { title: string; description?: ReactNode; footer?: ReactNode; children?: ReactNode }) {
  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-xl">
          <h1>{title}</h1>
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      {children && <CardContent>{children}</CardContent>}
      {footer && <CardFooter className="justify-center text-center text-sm text-muted-foreground">{footer}</CardFooter>}
    </Card>
  );
}

export function TextLink(props: ComponentProps<typeof Link>) {
  return <Link {...props} className="font-medium text-foreground underline underline-offset-4" />;
}

export function EmailField(props: ComponentProps<typeof Input>) {
  return (
    <Field>
      <FieldLabel htmlFor="email">Email</FieldLabel>
      <Input id="email" type="email" autoComplete="username" required placeholder="you@company.com" {...props} />
    </Field>
  );
}

export function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <Button type="submit" disabled={busy}>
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
      <Button type="button" variant="outline" disabled={busy} onClick={go}>
        {busy && <Spinner />}
        Continue with Google
      </Button>
      <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">or</FieldSeparator>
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
    <AuthCard title="Check your email" description={<>We sent a link to <span className="font-medium text-foreground">{email}</span>.</>} footer={<TextLink href="/sign-in">Back to sign in</TextLink>}>
      <div className="flex flex-col items-center gap-4 text-center text-sm text-muted-foreground">
        <MailCheck className="size-8 text-primary" aria-hidden />
        <p>{children} Nothing there? Look in the spam folder.</p>
        <Button variant="outline" disabled={busy} onClick={resend}>
          {busy && <Spinner />}
          Send it again
        </Button>
      </div>
    </AuthCard>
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
