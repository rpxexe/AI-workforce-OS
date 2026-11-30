"use client";

// Phase 19: platform admins. One role. New admins are invited (a one-time enrollment link to hand over); an admin who lost the
// authenticator and the recovery codes gets a 2FA reset (sessions end, re-enrollment through a new link).
import type { PlatformAdminInfo, PlatformEnrollmentLink, PlatformMe } from "@workforce/shared";
import { Copy, KeyRound, UserCheck, UserX, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { RelativeTime } from "@/components/customers/meta";
import { ErrorState, LoadingState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApi, useApiQuery } from "@/lib/api";

export function PlatformAdmins() {
  const api = useApi();
  const { data, error, reload } = useApiQuery<PlatformAdminInfo[]>("/platform/admins");
  const { data: me } = useApiQuery<PlatformMe>("/platform/auth/me");
  const [inviting, setInviting] = useState(false);
  const [link, setLink] = useState<{ email: string; link: PlatformEnrollmentLink } | null>(null);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);

  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <LoadingState />;

  const reset = (a: PlatformAdminInfo) =>
    setConfirm({
      title: `Reset two-factor authentication for ${a.email}?`,
      description: "Their sessions end, their authenticator and recovery codes stop working, and they set up again through a new link (24 hours).",
      confirmLabel: "Reset 2FA",
      onConfirm: async () => {
        setConfirm(null);
        const l = await api<PlatformEnrollmentLink>(`/platform/admins/${a.id}/reset-2fa`, { method: "POST", toast: "Two-factor authentication reset" }).catch(() => null);
        if (l) setLink({ email: a.email, link: l });
        reload();
      },
    });
  const disable = (a: PlatformAdminInfo) =>
    setConfirm({
      title: `Disable ${a.email}?`,
      description: "Their sessions end and they cannot sign in until enabled again. Their past actions stay in the activity log.",
      confirmLabel: "Disable",
      onConfirm: async () => {
        setConfirm(null);
        await api(`/platform/admins/${a.id}/disable`, { method: "POST", toast: "Admin disabled" }).catch(() => {});
        reload();
      },
    });
  const enable = async (a: PlatformAdminInfo) => {
    await api(`/platform/admins/${a.id}/enable`, { method: "POST", toast: "Admin enabled" }).catch(() => {});
    reload();
  };
  const myId = me?.admin.id;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button onClick={() => setInviting(true)}>
          <UserPlus aria-hidden /> Invite admin
        </Button>
      </div>
      <Card className="gap-0 py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Admin</TableHead>
              <TableHead className="hidden md:table-cell">Added by</TableHead>
              <TableHead className="text-right">Last sign-in</TableHead>
              <TableHead className="w-24">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((a) => (
              <TableRow key={a.id}>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{a.name}</span>
                    <span className="hidden truncate text-muted-foreground sm:inline">{a.email}</span>
                    {a.id === myId && <Badge variant="secondary">You</Badge>}
                    {!a.enrolled && <Badge variant="outline">Setup pending</Badge>}
                    {a.status === "DISABLED" && <Badge variant="outline">Disabled</Badge>}
                    {a.lockedUntil && <Badge variant="outline">Locked</Badge>}
                  </span>
                </TableCell>
                <TableCell className="hidden text-muted-foreground md:table-cell">{a.createdBy}</TableCell>
                <TableCell className="text-right text-muted-foreground">{a.lastLoginAt ? <RelativeTime iso={a.lastLoginAt} /> : "Never"}</TableCell>
                <TableCell>
                  {a.id !== myId && (
                    <span className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" aria-label={`Reset 2FA for ${a.email}`} onClick={() => reset(a)}>
                        <KeyRound aria-hidden />
                      </Button>
                      {a.status === "ACTIVE" ? (
                        <Button variant="ghost" size="icon" aria-label={`Disable ${a.email}`} onClick={() => disable(a)}>
                          <UserX aria-hidden />
                        </Button>
                      ) : (
                        <Button variant="ghost" size="icon" aria-label={`Enable ${a.email}`} onClick={() => enable(a)}>
                          <UserCheck aria-hidden />
                        </Button>
                      )}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <InviteDialog
        open={inviting}
        onClose={() => setInviting(false)}
        onInvited={(email, l) => {
          setInviting(false);
          setLink({ email, link: l });
          reload();
        }}
      />
      <LinkDialog shown={link} onClose={() => setLink(null)} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

function InviteDialog({ open, onClose, onInvited }: { open: boolean; onClose: () => void; onInvited: (email: string, link: PlatformEnrollmentLink) => void }) {
  const api = useApi();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const l = await api<PlatformEnrollmentLink>("/platform/admins", { method: "POST", body: { email, name } }).catch(() => null);
    setBusy(false);
    if (!l) return;
    onInvited(email, l);
    setEmail("");
    setName("");
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite a platform admin</DialogTitle>
          <DialogDescription>They get full platform access. You hand them a one-time setup link; nothing is emailed.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="invite-name">Name</FieldLabel>
          <Input id="invite-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="invite-email">Email</FieldLabel>
          <Input id="invite-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !email.includes("@") || !name.trim()} onClick={submit}>
            Create link
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinkDialog({ shown, onClose }: { shown: { email: string; link: PlatformEnrollmentLink } | null; onClose: () => void }) {
  const copy = () => shown && navigator.clipboard.writeText(shown.link.url).then(() => toast.success("Link copied"));
  return (
    <Dialog open={shown !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Setup link for {shown?.email}</DialogTitle>
          <DialogDescription>
            Send it over a channel you trust. It works once, until {shown && new Date(shown.link.expiresAt).toLocaleString()}. It is not shown again.
          </DialogDescription>
        </DialogHeader>
        <code className="rounded-md border bg-muted px-3 py-2 font-mono text-xs break-all select-all">{shown?.link.url}</code>
        <DialogFooter>
          <Button variant="outline" onClick={copy}>
            <Copy aria-hidden /> Copy
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
