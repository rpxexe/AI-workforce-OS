"use client";

import { useAuth, useOrganization } from "@clerk/nextjs";
import type { MemberPhoneInfo } from "@workforce/shared";
import { useState, type FormEvent } from "react";
import { LoadingState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/workspace";

export type TeamMember = { userId: string; name: string; email: string; phone: string | null };

/** The organization's members (from Clerk) with the phones they take bridge calls on; undefined while loading. */
export function useTeam(enabled = true) {
  // shortcut: the first 100 members, page when an organization has more
  const { memberships } = useOrganization({ memberships: enabled ? { pageSize: 100 } : undefined });
  const phones = useApiQuery<MemberPhoneInfo[]>(enabled ? "/member-phones" : null);
  const team: TeamMember[] | undefined =
    memberships?.data && phones.data
      ? memberships.data.flatMap(({ publicUserData: u }) =>
          u?.userId
            ? [{ userId: u.userId, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.identifier, email: u.identifier, phone: phones.data!.find((p) => p.userId === u.userId)?.phone ?? null }]
            : [],
        )
      : undefined;
  return { team, error: phones.error, reload: phones.reload };
}

function MemberPhone({ person, canEdit, onSaved }: { person: TeamMember; canEdit: boolean; onSaved: () => void }) {
  const api = useApi();
  const [draft, setDraft] = useState(person.phone ?? "");
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/member-phones/${encodeURIComponent(person.userId)}`, { method: "PUT", body: { phone: draft.trim() || null }, toast: draft.trim() ? "Phone saved" : "Phone removed" });
      onSaved();
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
    }
  };
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>{person.name}</ItemTitle>
        <ItemDescription>{person.email}</ItemDescription>
      </ItemContent>
      <ItemActions>
        {canEdit ? (
          <form onSubmit={save} className="flex gap-2">
            <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="+919811000002" inputMode="tel" className="w-44 font-mono" aria-label={`Phone of ${person.name}`} />
            <Button type="submit" variant="outline" disabled={busy || draft.trim() === (person.phone ?? "")}>
              {busy ? "Saving" : "Save"}
            </Button>
          </form>
        ) : (
          <span className="font-mono text-sm text-muted-foreground">{person.phone ?? "No phone"}</span>
        )}
      </ItemActions>
    </Item>
  );
}

/** The phone each team member takes bridge calls on. People edit their own; admins edit everyone's. */
export function TeamPhones() {
  const { userId } = useAuth();
  const isAdmin = useIsAdmin();
  const { team, error, reload } = useTeam();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Team phones</CardTitle>
        <CardDescription>The phone each person takes calls on when you use Call with a salesperson.</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-destructive">{error.message}</p>
        ) : !team ? (
          <LoadingState />
        ) : (
          <ItemGroup className="gap-2">
            {team.map((p) => (
              <MemberPhone key={`${p.userId}:${p.phone}`} person={p} canEdit={isAdmin || p.userId === userId} onSaved={reload} />
            ))}
          </ItemGroup>
        )}
      </CardContent>
    </Card>
  );
}
