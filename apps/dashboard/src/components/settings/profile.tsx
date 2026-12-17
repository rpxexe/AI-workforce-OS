"use client";

// Settings > General > Profile: the signed-in person's name, email, password and devices.
import { useState, type FormEvent } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { NewPasswordFields } from "@/components/auth/parts";
import { formatDate } from "@/components/employees/meta";
import { PasswordInput } from "@/components/platform/auth-parts";
import { ErrorState, LoadingState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { useApi, useApiQuery } from "@/lib/api";
import { refreshSession, useAuth } from "@/lib/auth-client";
import { deviceName } from "@/lib/session";

type User = NonNullable<ReturnType<typeof useAuth>["user"]>;

/** Runs one change at a time; the toast in useApi says how it went. */
function useChange() {
  const [busy, setBusy] = useState(false);
  const run = async (change: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await change();
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function IdentityCard({ user }: { user: User }) {
  const api = useApi();
  const { busy, run } = useChange();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const saveName = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api("/auth/update-user", { method: "POST", body: { name: name.trim() }, toast: "Name saved" });
      await refreshSession();
    });
  };
  const saveEmail = (event: FormEvent) => {
    event.preventDefault();
    void run(() =>
      api("/auth/change-email", {
        method: "POST",
        body: { newEmail: email.trim(), callbackURL: "/settings?section=general&tab=profile" },
        toast: `Open the link we sent to ${user.email}, then the one we send to the new address`,
      }),
    );
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>Your team sees your name next to what you do.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="max-w-md">
          <form onSubmit={saveName}>
            <Field>
              <FieldLabel htmlFor="profile-name">Name</FieldLabel>
              <div className="flex gap-2">
                <Input id="profile-name" autoComplete="name" required maxLength={80} pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} />
                <Button type="submit" variant="outline" disabled={busy || name.trim() === user.name}>
                  Save
                </Button>
              </div>
            </Field>
          </form>
          <form onSubmit={saveEmail}>
            <Field>
              <FieldLabel htmlFor="profile-email">Email</FieldLabel>
              <div className="flex gap-2">
                <Input id="profile-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                <Button type="submit" variant="outline" disabled={busy || email.trim().toLowerCase() === user.email}>
                  Change
                </Button>
              </div>
              <FieldDescription>It changes after you confirm from both addresses.</FieldDescription>
            </Field>
          </form>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

function PasswordCard({ user, onChanged }: { user: User; onChanged: () => void }) {
  const api = useApi();
  const { busy, run } = useChange();
  const { data: accounts, error, reload } = useApiQuery<{ providerId: string }[]>("/auth/list-accounts");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [changes, setChanges] = useState(0);
  const change = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api("/auth/change-password", {
        method: "POST",
        body: { currentPassword: current, newPassword: next, revokeOtherSessions: true },
        toast: "Password changed. Other devices are signed out.",
      });
      setCurrent("");
      setNext("");
      setChanges((n) => n + 1); // empties "Confirm password" too
      await refreshSession(); // this browser got a new session too
      onChanged();
    });
  };
  const hasPassword = accounts?.some((a) => a.providerId === "credential");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Password</CardTitle>
        <CardDescription>{hasPassword === false ? "You have no password yet. Set one to sign in with your email too." : "Changing it signs you out on every other device."}</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : hasPassword !== false ? (
          <Skullet loading={!accounts} id="profile-password" label="Loading the password form">
            <form onSubmit={change}>
              <FieldGroup className="max-w-md">
                <Field>
                  <FieldLabel htmlFor="current-password">Current password</FieldLabel>
                  <PasswordInput id="current-password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
                </Field>
                <NewPasswordFields key={changes} label="New password" value={next} onChange={setNext} />
                <Button type="submit" className="self-start" disabled={busy}>
                  Change password
                </Button>
              </FieldGroup>
            </form>
          </Skullet>
        ) : (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(() =>
                api("/auth/request-password-reset", { method: "POST", body: { email: user.email, redirectTo: "/reset-password" }, toast: `Link sent to ${user.email}` }),
              )
            }
          >
            Email me a link to set a password
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

type Session = { id: string; token: string; userAgent?: string | null; ipAddress?: string | null; createdAt: string };

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE_SESSIONS: Session[] = [{ id: "sample-1", token: "", createdAt: "2026-01-01T00:00:00.000Z" }, { id: "sample-2", token: "", createdAt: "2026-01-01T00:00:00.000Z" }];

function DevicesCard({ sessions, reload, error }: { sessions?: Session[]; reload: () => void; error?: { message: string } }) {
  const api = useApi();
  const { sessionId } = useAuth();
  const { busy, run } = useChange();
  const end = (path: string, body: object, toast: string) => void run(() => api(path, { method: "POST", body, toast })).then(reload);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Signed-in devices</CardTitle>
        <CardDescription>Sign out a device you do not know, then change your password.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : (
          <Skullet data={sessions} sample={SAMPLE_SESSIONS} id="profile-devices" label="Loading devices">
            {(sessions) => (
              <div className="flex flex-col gap-4">
                <ItemGroup className="gap-2">
                  {sessions.map((s) => (
                    <Item key={s.id} variant="outline">
                      <ItemContent>
                        <ItemTitle>
                          {deviceName(s.userAgent)}
                          {s.id === sessionId && <Badge variant="secondary">This device</Badge>}
                        </ItemTitle>
                        <ItemDescription>
                          Signed in {formatDate(s.createdAt)}
                          {s.ipAddress && `, from ${s.ipAddress}`}
                        </ItemDescription>
                      </ItemContent>
                      {s.id !== sessionId && (
                        <ItemActions>
                          <Button variant="outline" size="sm" disabled={busy} onClick={() => end("/auth/revoke-session", { token: s.token }, "Device signed out")}>
                            Sign out
                          </Button>
                        </ItemActions>
                      )}
                    </Item>
                  ))}
                </ItemGroup>
                {sessions.length > 1 && (
                  <Button variant="outline" className="self-start" disabled={busy} onClick={() => end("/auth/revoke-other-sessions", {}, "Every other device is signed out")}>
                    Sign out every other device
                  </Button>
                )}
              </div>
            )}
          </Skullet>
        )}
      </CardContent>
    </Card>
  );
}

export function ProfileSettings() {
  const { user } = useAuth();
  const sessions = useApiQuery<Session[]>("/auth/list-sessions");
  if (!user) return <LoadingState />;
  return (
    <div className="flex flex-col gap-6">
      <IdentityCard key={`${user.name}:${user.email}`} user={user} />
      <PasswordCard user={user} onChanged={sessions.reload} />
      <DevicesCard sessions={sessions.data} reload={sessions.reload} error={sessions.error} />
    </div>
  );
}
