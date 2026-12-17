"use client";

// Settings > General > Organization: name, members and roles, invitations, leaving and deleting. The API enforces every rule
// shown here (the last owner stays, only owners make owners); the page only hides what would be refused.
import { MailPlus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { formatDate } from "@/components/employees/meta";
import { initials } from "@/components/nav-user";
import { ErrorState, LoadingState } from "@/components/states";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApi, useApiQuery } from "@/lib/api";
import { refreshSession, useAuth } from "@/lib/auth-client";
import { useMemberships, type Membership } from "@/lib/members";
import { useIsAdmin } from "@/lib/workspace";

const ROLES = [
  { id: "member", label: "Member" },
  { id: "admin", label: "Admin" },
  { id: "owner", label: "Owner" },
];
const labelOf = (role: string | null) => ROLES.find((r) => r.id === role)?.label ?? role ?? "Member";

function RoleSelect({
  id,
  label,
  value,
  onChange,
  isOwner,
  disabled,
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (role: string) => void;
  isOwner: boolean;
  disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} size="sm" className="w-28" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ROLES.filter((r) => isOwner || r.id !== "owner").map((r) => (
          <SelectItem key={r.id} value={r.id}>
            {r.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function NameCard({ organization }: { organization: { id: string; name: string } }) {
  const api = useApi();
  const isAdmin = useIsAdmin();
  const [name, setName] = useState(organization.name);
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api("/auth/organization/update", { method: "POST", body: { organizationId: organization.id, data: { name: name.trim() } }, toast: "Name saved" });
      await refreshSession();
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Organization</CardTitle>
        <CardDescription>The name your team sees, and the name in invitations.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save}>
          <Field>
            <FieldLabel htmlFor="org-name">Name</FieldLabel>
            <div className="flex max-w-md gap-2">
              <Input id="org-name" required maxLength={100} pattern=".*\S.*" disabled={!isAdmin} value={name} onChange={(e) => setName(e.target.value)} />
              {isAdmin && (
                <Button type="submit" variant="outline" disabled={busy || name.trim() === organization.name}>
                  {busy ? "Saving" : "Save"}
                </Button>
              )}
            </div>
          </Field>
        </form>
      </CardContent>
    </Card>
  );
}

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE_MEMBERS: Membership[] = Array.from({ length: 3 }, (_, i) => ({ id: `sample-${i}`, userId: `sample-${i}`, role: "member", user: { name: "Sample person", email: "person@example.com" } }));

function MembersCard({ isOwner }: { isOwner: boolean }) {
  const api = useApi();
  const isAdmin = useIsAdmin();
  const { userId } = useAuth();
  const { memberships, error, reload } = useMemberships();
  const [removing, setRemoving] = useState<Membership | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (path: string, body: object, toast: string) => {
    setBusy(true);
    try {
      await api(path, { method: "POST", body, toast });
      await refreshSession(); // the role changed may be one's own
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
      reload();
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Members</CardTitle>
        <CardDescription>Members do the daily work. Admins also change settings. Owners can also delete the organization.</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : (
          <Skullet data={memberships} sample={SAMPLE_MEMBERS} id="organization-members" label="Loading members">
            {(members) => (
              <ItemGroup className="gap-2">
                {members.map((m) => {
                  const canEdit = isAdmin && (isOwner || m.role !== "owner");
                  return (
                    <Item key={m.id} variant="outline">
                      <ItemMedia>
                        <Avatar>
                          <AvatarImage src={m.user.image ?? undefined} alt="" />
                          <AvatarFallback>{initials(m.user.name)}</AvatarFallback>
                        </Avatar>
                      </ItemMedia>
                      <ItemContent>
                        <ItemTitle>
                          {m.user.name}
                          {m.userId === userId && <Badge variant="secondary">You</Badge>}
                        </ItemTitle>
                        <ItemDescription>{m.user.email}</ItemDescription>
                      </ItemContent>
                      <ItemActions>
                        {canEdit ? (
                          <RoleSelect
                            label={`Role of ${m.user.name}`}
                            value={m.role}
                            isOwner={isOwner}
                            disabled={busy}
                            onChange={(role) => void act("/auth/organization/update-member-role", { memberId: m.id, role }, "Role changed")}
                          />
                        ) : (
                          <Badge variant="outline">{labelOf(m.role)}</Badge>
                        )}
                        {canEdit && m.userId !== userId && (
                          <Button variant="ghost" size="icon-sm" aria-label={`Remove ${m.user.name}`} disabled={busy} onClick={() => setRemoving(m)}>
                            <Trash2 aria-hidden />
                          </Button>
                        )}
                      </ItemActions>
                    </Item>
                  );
                })}
              </ItemGroup>
            )}
          </Skullet>
        )}
      </CardContent>
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.user.name}?</AlertDialogTitle>
            <AlertDialogDescription>They lose access right away. What they created stays.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && void act("/auth/organization/remove-member", { memberIdOrEmail: removing.id }, `${removing.user.name} removed`)}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

type Invitation = { id: string; email: string; role: string | null; status: string; expiresAt: string };

function InvitationsCard({ isOwner }: { isOwner: boolean }) {
  const api = useApi();
  const { data, error, reload } = useApiQuery<Invitation[]>("/auth/organization/list-invitations");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [busy, setBusy] = useState(false);
  const pending = data?.filter((i) => i.status === "pending") ?? [];

  const act = async (path: string, body: object, toast: string) => {
    setBusy(true);
    try {
      await api(path, { method: "POST", body, toast });
      reload();
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  };
  const invite = (to: string, as: string, resend = false) =>
    act("/auth/organization/invite-member", { email: to, role: as, resend }, `Invitation sent to ${to}`);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invitations</CardTitle>
        <CardDescription>The link in the email works only for the address it was sent to.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void invite(email.trim(), role).then((sent) => sent && setEmail(""));
          }}
        >
          <Field className="min-w-56 flex-1">
            <FieldLabel htmlFor="invite-email">Email</FieldLabel>
            <Input id="invite-email" type="email" required autoComplete="off" placeholder="colleague@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field className="w-auto">
            <FieldLabel htmlFor="invite-role">Role</FieldLabel>
            <RoleSelect id="invite-role" label="Role" value={role} onChange={setRole} isOwner={isOwner} />
          </Field>
          <Button type="submit" disabled={busy}>
            <MailPlus aria-hidden />
            Invite
          </Button>
        </form>
        {error ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : (
          pending.length > 0 && (
            <ItemGroup className="gap-2">
              {pending.map((i) => (
                <Item key={i.id} variant="outline">
                  <ItemContent>
                    <ItemTitle>{i.email}</ItemTitle>
                    <ItemDescription>
                      {labelOf(i.role)}, works until {formatDate(i.expiresAt)}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => void invite(i.email, i.role ?? "member", true)}>
                      Send again
                    </Button>
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act("/auth/organization/cancel-invitation", { invitationId: i.id }, "Invitation cancelled")}>
                      Cancel
                    </Button>
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          )
        )}
      </CardContent>
    </Card>
  );
}

function LeaveOrDelete({ organization, isOwner }: { organization: { id: string; name: string }; isOwner: boolean }) {
  const api = useApi();
  const router = useRouter();
  const [open, setOpen] = useState<"leave" | "delete" | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  const go = async () => {
    setBusy(true);
    try {
      if (open === "leave") await api("/auth/organization/leave", { method: "POST", body: { organizationId: organization.id }, toast: `You left ${organization.name}` });
      else await api("/organization", { method: "DELETE", body: { confirmName: typed }, toast: `${organization.name} deleted` });
      // Without an active organization the app asks which one to open.
      router.push("/dashboard");
      await refreshSession();
    } catch {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Leave or delete</CardTitle>
        <CardDescription>
          {isOwner ? "An organization needs an owner: make someone else an owner before you leave." : "You lose access right away. An admin can invite you again."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setOpen("leave")}>
          Leave organization
        </Button>
        {isOwner && (
          <Button variant="destructive" onClick={() => setOpen("delete")}>
            <Trash2 aria-hidden />
            Delete organization
          </Button>
        )}
      </CardContent>
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {open === "leave" ? "Leave" : "Delete"} {organization.name}?
            </DialogTitle>
            <DialogDescription>
              {open === "leave"
                ? "You lose access right away. What you created stays."
                : "This deletes every AI employee, conversation, customer, call and file in it, for everyone. It cannot be undone."}
            </DialogDescription>
          </DialogHeader>
          {open === "delete" && (
            <Field>
              <FieldLabel htmlFor="delete-organization">Type the organization&apos;s name to confirm</FieldLabel>
              <Input id="delete-organization" autoComplete="off" placeholder={organization.name} value={typed} onChange={(e) => setTyped(e.target.value)} />
            </Field>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy || (open === "delete" && typed.trim() !== organization.name.trim())} onClick={() => void go()}>
              {open === "leave" ? "Leave" : "Delete permanently"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export function OrganizationSettings() {
  const { organization } = useAuth();
  const isAdmin = useIsAdmin();
  if (!organization) return <LoadingState />;
  const isOwner = organization.role.split(",").includes("owner");
  return (
    <div className="flex flex-col gap-6">
      <NameCard key={organization.name} organization={organization} />
      <MembersCard isOwner={isOwner} />
      {isAdmin && <InvitationsCard isOwner={isOwner} />}
      <LeaveOrDelete organization={organization} isOwner={isOwner} />
    </div>
  );
}
