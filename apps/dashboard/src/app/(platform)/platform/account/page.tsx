"use client";

// Phase 19: the signed-in platform admin's own account: password, recovery codes, sessions.
import type { PlatformMe, PlatformSessionInfo } from "@workforce/shared";
import { ClipboardCheck, Globe, KeyRound, LockKeyhole, LogOut, Monitor, RefreshCw, ShieldCheck, Smartphone, type LucideIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { RelativeTime } from "@/components/customers/meta";
import { CodeInput, PasswordInput, PasswordStrength, RecoveryCodes } from "@/components/platform/auth-parts";
import { PlatformAvatar } from "@/components/platform/meta";
import { ErrorState, PageHeader } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useApi, useApiQuery } from "@/lib/api";

export default function PlatformAccountPage() {
  const sessions = useApiQuery<PlatformSessionInfo[]>("/platform/auth/sessions");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Account" description="Your platform sign-in: password, recovery codes and where you are signed in." />
      <Profile sessions={sessions.data} />
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <ChangePassword />
        </div>
        <div className="lg:col-span-2">
          <RegenerateCodes />
        </div>
      </div>
      <Sessions query={sessions} />
    </div>
  );
}

/** Who is signed in, and the state of their sign-in protection at a glance. */
function Profile({ sessions }: { sessions: PlatformSessionInfo[] | undefined }) {
  const { data: me } = useApiQuery<PlatformMe>("/platform/auth/me");
  const current = sessions?.find((s) => s.current);
  const facts: { icon: LucideIcon; label: string; value: React.ReactNode }[] = [
    { icon: ShieldCheck, label: "Two-factor", value: "On, required" },
    { icon: Monitor, label: "Signed in on", value: sessions ? `${sessions.length} ${sessions.length === 1 ? "browser" : "browsers"}` : "…" },
    { icon: Globe, label: "This session started", value: current ? <RelativeTime iso={current.createdAt} /> : "…" },
  ];
  return (
    <Card>
      <CardContent className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          {me ? <PlatformAvatar name={me.admin.name || me.admin.email} kind="person" className="size-14 text-base" /> : <Skeleton className="size-14 rounded-full" />}
          <div className="flex min-w-0 flex-col gap-1">
            {me ? (
              <>
                <span className="truncate text-lg font-semibold">{me.admin.name || "Platform admin"}</span>
                <span className="truncate text-sm text-muted-foreground">{me.admin.email}</span>
              </>
            ) : (
              <>
                <Skeleton className="h-6 w-40" />
                <Skeleton className="h-4 w-56" />
              </>
            )}
            <div className="flex flex-wrap gap-1.5 pt-1">
              <Badge variant="outline" className="border-success/40 text-success">
                <ShieldCheck aria-hidden /> {me?.admin.role === "OWNER" ? "Owner" : "Staff"}
              </Badge>
              {me?.admin.marketplaceReviewer && (
                <Badge variant="secondary">
                  <ClipboardCheck aria-hidden /> Marketplace reviewer
                </Badge>
              )}
            </div>
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-4 md:gap-8">
          {facts.map(({ icon: Icon, label, value }) => (
            <div key={label} className="flex flex-col gap-1">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Icon className="size-3.5" aria-hidden /> {label}
              </dt>
              <dd className="text-sm font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function ChangePassword() {
  const api = useApi();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const mismatch = repeat.length > 0 && repeat !== next;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/platform/auth/password", {
        method: "POST",
        body: { currentPassword: current, newPassword: next, code },
        toast: { success: "Password changed", description: "Your other sessions were ended." },
      });
      setCurrent("");
      setNext("");
      setRepeat("");
    } catch {
      // the toast says why
    }
    setCode("");
    setBusy(false);
  };

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LockKeyhole className="size-4 text-muted-foreground" aria-hidden /> Change password
        </CardTitle>
        <CardDescription>Signs you out everywhere else.</CardDescription>
      </CardHeader>
      <form onSubmit={submit} className="flex flex-1 flex-col">
        <CardContent className="flex-1">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="current-password">Current password</FieldLabel>
              <PasswordInput id="current-password" icon={LockKeyhole} autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="new-password">New password</FieldLabel>
                <PasswordInput id="new-password" icon={KeyRound} autoComplete="new-password" minLength={12} required value={next} onChange={(e) => setNext(e.target.value)} />
              </Field>
              <Field data-invalid={mismatch || undefined}>
                <FieldLabel htmlFor="repeat-password">Repeat it</FieldLabel>
                <PasswordInput id="repeat-password" icon={KeyRound} autoComplete="new-password" required aria-invalid={mismatch} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
                {mismatch && <FieldError>The passwords are different.</FieldError>}
              </Field>
            </div>
            <Field>
              <PasswordStrength password={next} />
              <FieldDescription>At least 12 characters. A short sentence works well.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="password-code">Authenticator code</FieldLabel>
              <CodeInput id="password-code" value={code} onChange={setCode} />
            </Field>
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-end border-t pt-6">
          <Button type="submit" disabled={busy || mismatch || next.length < 12 || repeat !== next || code.length !== 6}>
            {busy ? <Spinner /> : <LockKeyhole aria-hidden />} Change password
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function RegenerateCodes() {
  const api = useApi();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const result = await api<{ recoveryCodes: string[] }>("/platform/auth/recovery-codes", { method: "POST", body: { code } }).catch(() => null);
    if (result) setCodes(result.recoveryCodes);
    setCode("");
    setBusy(false);
  };

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden /> Recovery codes
        </CardTitle>
        <CardDescription>Ten single-use codes for when your authenticator is not at hand.</CardDescription>
      </CardHeader>
      <form onSubmit={submit} className="flex flex-1 flex-col">
        <CardContent className="flex flex-1 flex-col gap-4">
          <Alert>
            <RefreshCw aria-hidden />
            <AlertTitle>New codes replace the old ones</AlertTitle>
            <AlertDescription>Every earlier code stops working, used or not. Make new ones if you lost them or used most.</AlertDescription>
          </Alert>
          <Field>
            <FieldLabel htmlFor="codes-code">Authenticator code</FieldLabel>
            <CodeInput id="codes-code" value={code} onChange={setCode} />
          </Field>
        </CardContent>
        <CardFooter className="justify-end border-t pt-6">
          <Button type="submit" variant="outline" disabled={busy || code.length !== 6}>
            {busy ? <Spinner /> : <RefreshCw aria-hidden />} Make new codes
          </Button>
        </CardFooter>
      </form>
      {/* Closing only through the required "I saved these codes", so they are not lost by a stray click. */}
      <Dialog open={codes !== null}>
        <DialogContent showCloseButton={false} onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Your new recovery codes</DialogTitle>
            <DialogDescription>The old codes no longer work.</DialogDescription>
          </DialogHeader>
          {codes && <RecoveryCodes codes={codes} doneLabel="Done" onDone={() => setCodes(null)} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// Stands in for the real list so Skullet can draw a skeleton the shape of it; never shown as data.
const SESSION_SAMPLE: PlatformSessionInfo[] = Array.from({ length: 2 }, (_, i) => ({
  id: `sample-${i}`,
  ip: "10.0.0.1",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0",
  createdAt: "2026-01-01T00:00:00.000Z",
  lastSeenAt: "2026-01-01T00:00:00.000Z",
  current: i === 0,
}));

/** "Chrome on Windows" from a user agent; the raw string stays in the tooltip-free description for anything unusual. */
function deviceOf(userAgent: string | null): { label: string; mobile: boolean } {
  if (!userAgent) return { label: "Unknown browser", mobile: false };
  const browser = /Edg\//.test(userAgent) ? "Edge" : /OPR\//.test(userAgent) ? "Opera" : /Firefox\//.test(userAgent) ? "Firefox" : /Chrome\//.test(userAgent) ? "Chrome" : /Safari\//.test(userAgent) ? "Safari" : "Browser";
  const os = /Windows/.test(userAgent) ? "Windows" : /iPhone|iPad/.test(userAgent) ? "iOS" : /Android/.test(userAgent) ? "Android" : /Mac OS X/.test(userAgent) ? "macOS" : /Linux/.test(userAgent) ? "Linux" : null;
  return { label: os ? `${browser} on ${os}` : browser, mobile: /Mobile|iPhone|Android/.test(userAgent) };
}

function Sessions({ query }: { query: ReturnType<typeof useApiQuery<PlatformSessionInfo[]>> }) {
  const api = useApi();
  const { data, error, reload } = query;
  const [ending, setEnding] = useState(false);
  const end = async (s: PlatformSessionInfo) => {
    await api(`/platform/auth/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE", toast: "Session ended" }).catch(() => {});
    reload();
  };
  const others = data?.filter((s) => !s.current) ?? [];
  // One request per session: the API ends sessions one at a time.
  const endOthers = async () => {
    setEnding(true);
    await Promise.all(others.map((s) => api(`/platform/auth/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE", toast: false }).catch(() => {})));
    setEnding(false);
    reload();
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Monitor className="size-4 text-muted-foreground" aria-hidden /> Active sessions
        </CardTitle>
        <CardDescription>Where you are signed in. A session ends after 30 minutes idle or 8 hours.</CardDescription>
        {others.length > 0 && (
          <CardAction>
            <Button variant="outline" size="sm" disabled={ending} onClick={endOthers}>
              {ending ? <Spinner /> : <LogOut aria-hidden />} Sign out other sessions
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {error ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : (
          <Skullet data={data} sample={SESSION_SAMPLE} id="platform-sessions" label="Loading sessions">
            {(data) => (
              <ItemGroup className="gap-2">
                {data.map((s) => {
                  const device = deviceOf(s.userAgent);
                  const Icon = device.mobile ? Smartphone : Monitor;
                  return (
                    <Item key={s.id} variant="outline" size="sm" className={s.current ? "border-primary/40 bg-primary/5" : undefined}>
                      <ItemMedia variant="icon">
                        <Icon aria-hidden />
                      </ItemMedia>
                      <ItemContent className="min-w-0">
                        <ItemTitle>
                          {device.label}
                          {s.current && <Badge variant="secondary">This browser</Badge>}
                        </ItemTitle>
                        <ItemDescription>
                          {s.ip ?? "Unknown IP"} · signed in <RelativeTime iso={s.createdAt} /> · active <RelativeTime iso={s.lastSeenAt} />
                        </ItemDescription>
                      </ItemContent>
                      {!s.current && (
                        <ItemActions>
                          <Button variant="ghost" size="sm" onClick={() => end(s)}>
                            <LogOut aria-hidden /> Sign out
                          </Button>
                        </ItemActions>
                      )}
                    </Item>
                  );
                })}
              </ItemGroup>
            )}
          </Skullet>
        )}
      </CardContent>
    </Card>
  );
}
