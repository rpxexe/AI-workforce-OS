"use client";

// The active organization: the menu in the header, the form that creates one, and the page for someone without one.
import { Building2, Check, ChevronsUpDown, Plus, Settings } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { LoadingState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { useApi, useApiQuery } from "@/lib/api";
import { refreshSession, useAuth } from "@/lib/auth-client";

/** Makes an organization the active one and opens its dashboard. */
function useSwitchOrganization() {
  const api = useApi();
  const router = useRouter();
  return async (organizationId: string) => {
    await api("/auth/organization/set-active", { method: "POST", body: { organizationId } });
    await refreshSession();
    router.push("/dashboard");
  };
}

function CreateOrganization({ onDone }: { onDone?: () => void }) {
  const api = useApi();
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      // The API asks for a unique short name that nobody ever sees. The new organization becomes the active one.
      await api("/auth/organization/create", { method: "POST", body: { name: name.trim(), slug: crypto.randomUUID() }, toast: `${name.trim()} created` });
      await refreshSession();
      onDone?.();
      router.push("/dashboard");
    } catch {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit}>
      <Field>
        <FieldLabel htmlFor="organization-name">Organization name</FieldLabel>
        <div className="flex gap-2">
          <Input id="organization-name" required maxLength={100} pattern=".*\S.*" autoComplete="organization" placeholder="Acme" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={busy}>
            {busy && <Spinner />}
            Create
          </Button>
        </div>
      </Field>
    </form>
  );
}

export function OrganizationSwitcher() {
  const { organization, organizations } = useAuth();
  const switchTo = useSwitchOrganization();
  const [creating, setCreating] = useState(false);
  if (!organization) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={`Organization: ${organization.name}`}>
            <Building2 aria-hidden />
            <span className="hidden max-w-36 truncate sm:inline">{organization.name}</span>
            <ChevronsUpDown className="text-muted-foreground" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="text-xs text-muted-foreground">Organizations</DropdownMenuLabel>
          {organizations.map((o) => (
            <DropdownMenuItem key={o.id} onSelect={() => o.id !== organization.id && void switchTo(o.id).catch(() => {})}>
              <span className="min-w-0 flex-1 truncate">{o.name}</span>
              {o.id === organization.id && <Check aria-label="Active" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setCreating(true)}>
            <Plus aria-hidden />
            Create organization
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/settings?section=general&tab=organization">
              <Settings aria-hidden />
              Members and settings
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create organization</DialogTitle>
            <DialogDescription>It has its own AI employees, customers, members and billing.</DialogDescription>
          </DialogHeader>
          <CreateOrganization onDone={() => setCreating(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

type PendingInvitation = { id: string; organizationName: string; expiresAt: string };

export function ChooseOrganization() {
  const api = useApi();
  const router = useRouter();
  const { organizations } = useAuth();
  const switchTo = useSwitchOrganization();
  const invitations = useApiQuery<PendingInvitation[]>("/auth/organization/list-user-invitations");
  const [opened] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const pending = invitations.data?.filter((i) => Date.parse(i.expiresAt) > opened) ?? [];

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    // The toast in useApi says what went wrong.
    await action().catch(() => {});
    setBusy(false);
  };
  const accept = async (invitationId: string) => {
    await api("/auth/organization/accept-invitation", { method: "POST", body: { invitationId } });
    await refreshSession();
    router.push("/dashboard");
  };

  return (
    <Card className="mx-auto my-6 w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h1>Choose an organization</h1>
        </CardTitle>
        <CardDescription>Everything in Avoxbot belongs to an organization. Create one, or pick one you belong to or are invited to.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {!invitations.data && !invitations.error && <LoadingState rows={1} />}
        {organizations.length + pending.length > 0 && (
          <ItemGroup className="gap-2">
            {organizations.map((o) => (
              <Item key={o.id} variant="outline">
                <ItemContent>
                  <ItemTitle>{o.name}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => switchTo(o.id))}>
                    Open
                  </Button>
                </ItemActions>
              </Item>
            ))}
            {pending.map((i) => (
              <Item key={i.id} variant="outline">
                <ItemContent>
                  <ItemTitle>{i.organizationName}</ItemTitle>
                  <ItemDescription>You are invited</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button size="sm" disabled={busy} onClick={() => void act(() => accept(i.id))}>
                    Accept
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
        <CreateOrganization />
      </CardContent>
    </Card>
  );
}
