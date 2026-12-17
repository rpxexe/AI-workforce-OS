"use client";

// Phase 19: platform admins. Owners do everything and are named on the server only; staff read, and change what an owner switched on for them. New admins are invited (a one-time enrollment link to hand over); an admin who lost the
// authenticator and the recovery codes gets a 2FA reset (sessions end, re-enrollment through a new link).
import type { PlatformAdminInfo, PlatformEnrollmentLink, PlatformMe, PlatformPermission } from "@workforce/shared";
import { PLATFORM_PERMISSION_IDS, PLATFORM_PERMISSIONS } from "@workforce/shared";
import { Check, CircleCheck, ClipboardCheck, Clock, Copy, Crown, EllipsisVertical, KeyRound, LinkIcon, Lock, Mail, ShieldUser, SlidersHorizontal, UserCheck, UserPlus, UserRound, Trash2, UserX } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { RelativeTime } from "@/components/customers/meta";
import { PlatformAvatar } from "@/components/platform/meta";
import { Skeleton as Skullet } from "skullet/react";
import { ErrorState, PageHeader, StatTile } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApi, useApiQuery } from "@/lib/api";

// Stands in for the real list so Skullet can draw a skeleton the shape of this page; never shown as data.
const ADMINS_SAMPLE: PlatformAdminInfo[] = Array.from({ length: 3 }, (_, i) => ({
  id: `sample-${i}`,
  email: "admin@example.com",
  name: "Sample admin",
  status: "ACTIVE",
  role: i === 0 ? "OWNER" : "STAFF",
  permissions: ["incidents"],
  enrolled: true,
  marketplaceReviewer: i === 0,
  lastLoginAt: "2026-01-01T00:00:00.000Z",
  lockedUntil: null,
  createdBy: "cli",
  createdAt: "2026-01-01T00:00:00.000Z",
}));

export function PlatformAdmins() {
  const api = useApi();
  const { data, error, reload } = useApiQuery<PlatformAdminInfo[]>("/platform/admins");
  const { data: me } = useApiQuery<PlatformMe>("/platform/auth/me");
  const [inviting, setInviting] = useState(false);
  const [link, setLink] = useState<{ email: string; link: PlatformEnrollmentLink } | null>(null);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [access, setAccess] = useState<PlatformAdminInfo | null>(null);
  const owner = me?.admin.role === "OWNER";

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
  const remove = (a: PlatformAdminInfo) =>
    setConfirm({
      title: `Delete ${a.email}?`,
      description: "They are signed out and their account is gone for good. Their past actions stay in the activity log. To let them back in, invite them again.",
      confirmLabel: "Delete admin",
      onConfirm: async () => {
        setConfirm(null);
        await api(`/platform/admins/${a.id}`, { method: "DELETE", toast: "Admin deleted" }).catch(() => {});
        reload();
      },
    });
  const enable = async (a: PlatformAdminInfo) => {
    await api(`/platform/admins/${a.id}/enable`, { method: "POST", toast: "Admin enabled" }).catch(() => {});
    reload();
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Admins" description="People who can sign in to the platform area. Staff can see everything; what they can change is up to the owners.">
        {owner && (
          <Button onClick={() => setInviting(true)}>
            <UserPlus aria-hidden /> Invite admin
          </Button>
        )}
      </PageHeader>

      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
      <Skullet data={data && me ? { data, myId: me.admin.id } : undefined} sample={{ data: ADMINS_SAMPLE, myId: ADMINS_SAMPLE[0]!.id }} id="platform-admins" label="Loading admins">
        {({ data, myId }) => {
          // Waits for the signed-in admin too: the list draws once, when both are in, so the "You" row is always marked.
          const active = data.filter((a) => a.status === "ACTIVE");
          const owners = active.filter((a) => a.role === "OWNER").length;
          const reviewers = active.filter((a) => a.marketplaceReviewer).length;
          const pending = active.filter((a) => !a.enrolled).length;
          const locked = data.filter((a) => a.lockedUntil).length;
          return (
      <div className="flex flex-col gap-6">
      <section aria-label="Summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Admins" icon={ShieldUser} value={active.length} hint={data.length > active.length ? `${data.length - active.length} disabled` : "All active"} />
        <StatTile label="Owners" icon={Crown} value={owners} hint={owners < 2 ? "Keep two, in case one is locked out" : "Control everything"} />
        <StatTile label="Setup pending" icon={KeyRound} value={pending} hint="Invited, not enrolled yet" />
        <StatTile label="Locked" icon={Lock} value={locked} hint="Too many failed sign-ins" />
      </section>

      {owners === 0 && (
        <Alert variant="destructive">
          <Crown aria-hidden />
          <AlertTitle>No owner yet</AlertTitle>
          <AlertDescription>Nobody can manage admins, providers or prices. On the server, run: pnpm --filter @workforce/api platform:make-owner --email you@example.com</AlertDescription>
        </Alert>
      )}
      {reviewers === 0 && (
        <Alert>
          <ClipboardCheck aria-hidden />
          <AlertTitle>No marketplace reviewers</AlertTitle>
          <AlertDescription>Turn on “Marketplace review” for at least one admin, or submitted listings can never be approved.</AlertDescription>
        </Alert>
      )}

      <Card className="gap-0 py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Admin</TableHead>
              <TableHead className="hidden sm:table-cell">Status</TableHead>
              <TableHead>Can change</TableHead>
              <TableHead className="hidden text-right md:table-cell">Last sign-in</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((a) => (
              <TableRow key={a.id} className={a.id === myId ? "bg-primary/5" : a.status === "DISABLED" ? "opacity-60" : undefined}>
                <TableCell className="max-w-72">
                  <span className="flex min-w-0 items-center gap-3">
                    <PlatformAvatar name={a.name || a.email} kind="person" />
                    <span className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium">{a.name}</span>
                        {a.id === myId && (
                          <Badge className="rounded-full" aria-label="This is you">
                            You
                          </Badge>
                        )}
                        {a.role === "OWNER" && (
                          <Badge variant="secondary">
                            <Crown aria-hidden /> Owner
                          </Badge>
                        )}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{a.email}</span>
                    </span>
                  </span>
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <StatusBadge admin={a} />
                </TableCell>
                <TableCell>
                  <span className="text-sm text-muted-foreground">{accessText(a)}</span>
                </TableCell>
                <TableCell className="hidden text-right text-muted-foreground md:table-cell">{a.lastLoginAt ? <RelativeTime iso={a.lastLoginAt} /> : "Never"}</TableCell>
                <TableCell>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${a.email}`}>
                        <EllipsisVertical aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => navigator.clipboard.writeText(a.email).then(() => toast.success("Email copied"))}>
                        <Copy aria-hidden />
                        Copy email
                      </DropdownMenuItem>
                      {/* Owners (you included) are changed on the server only. */}
                      {owner && a.role !== "OWNER" && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => setAccess(a)}>
                            <SlidersHorizontal aria-hidden />
                            Permissions
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => reset(a)}>
                            <KeyRound aria-hidden />
                            Reset 2FA
                          </DropdownMenuItem>
                          {a.status === "ACTIVE" ? (
                            <DropdownMenuItem variant="destructive" onSelect={() => disable(a)}>
                              <UserX aria-hidden />
                              Disable
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem onSelect={() => enable(a)}>
                              <UserCheck aria-hidden />
                              Enable
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem variant="destructive" onSelect={() => remove(a)}>
                            <Trash2 aria-hidden />
                            Delete
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      </div>
          );
        }}
      </Skullet>
      )}

      <InviteDialog
        open={inviting}
        onClose={() => setInviting(false)}
        onInvited={(email, l) => {
          setInviting(false);
          setLink({ email, link: l });
          reload();
        }}
      />
      {access && (
        <PermissionsDialog
          key={access.id}
          admin={access}
          onClose={() => {
            setAccess(null);
            reload();
          }}
        />
      )}
      <LinkDialog shown={link} onClose={() => setLink(null)} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

const accessText = (a: PlatformAdminInfo) =>
  a.role === "OWNER" ? "Everything" : [...a.permissions.map((p) => PLATFORM_PERMISSIONS[p].label), ...(a.marketplaceReviewer ? ["Marketplace review"] : [])].join(", ") || "View only";

/** What one staff member may change. Each switch saves by itself and applies to their next click. */
function PermissionsDialog({ admin, onClose }: { admin: PlatformAdminInfo; onClose: () => void }) {
  const api = useApi();
  const [permissions, setPermissions] = useState(admin.permissions);
  const [reviewer, setReviewer] = useState(admin.marketplaceReviewer);
  const [busy, setBusy] = useState(false);
  const save = async (request: Promise<unknown>, done: () => void) => {
    setBusy(true);
    await request.then(done, () => {}); // the toast says why it failed
    setBusy(false);
  };
  const toggle = (p: PlatformPermission, on: boolean) => {
    const next = on ? [...permissions, p] : permissions.filter((x) => x !== p);
    void save(api(`/platform/admins/${admin.id}/permissions`, { method: "PUT", body: { permissions: next }, toast: false }), () => setPermissions(next));
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>What {admin.name || admin.email} can change</DialogTitle>
          <DialogDescription>They can see everything in the platform area. Admins, default providers, prices, app controls and deleting a customer stay with owners.</DialogDescription>
        </DialogHeader>
        <FieldGroup className="gap-4">
          {PLATFORM_PERMISSION_IDS.map((p) => (
            <Field key={p} orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={`can-${p}`}>{PLATFORM_PERMISSIONS[p].label}</FieldLabel>
                <FieldDescription>{PLATFORM_PERMISSIONS[p].help}</FieldDescription>
              </FieldContent>
              <Switch id={`can-${p}`} checked={permissions.includes(p)} disabled={busy} onCheckedChange={(on) => toggle(p, on)} />
            </Field>
          ))}
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="can-review">Marketplace review</FieldLabel>
              <FieldDescription>Approve listings, act on reports and suspend listings</FieldDescription>
            </FieldContent>
            <Switch
              id="can-review"
              checked={reviewer}
              disabled={busy}
              onCheckedChange={(enabled) => void save(api(`/platform/admins/${admin.id}/marketplace-reviewer`, { method: "POST", body: { enabled }, toast: false }), () => setReviewer(enabled))}
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One status per admin, most important first: disabled, locked, setup pending, then active. */
function StatusBadge({ admin: a }: { admin: PlatformAdminInfo }) {
  if (a.status === "DISABLED") return <Badge variant="outline">Disabled</Badge>;
  if (a.lockedUntil) return <Badge variant="destructive">Locked</Badge>;
  if (!a.enrolled)
    return (
      <Badge variant="outline" className="border-warning/40 text-warning">
        Setup pending
      </Badge>
    );
  return (
    <Badge variant="outline" className="border-success/40 text-success">
      Active
    </Badge>
  );
}

/** What happens after an invite, shown in the dialog so nobody wonders whether an email went out. */
const INVITE_STEPS = ["You get a one-time setup link to hand over yourself; nothing is emailed.", "They open it within 24 hours, choose a password and add an authenticator app.", "They save their recovery codes, then land on the platform."];

function InviteDialog({ open, onClose, onInvited }: { open: boolean; onClose: () => void; onInvited: (email: string, link: PlatformEnrollmentLink) => void }) {
  const api = useApi();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && name.trim().length > 0;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    const l = await api<PlatformEnrollmentLink>("/platform/admins", { method: "POST", body: { email: email.trim(), name: name.trim() } }).catch(() => null);
    setBusy(false);
    if (!l) return;
    onInvited(email.trim(), l);
    setEmail("");
    setName("");
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader className="items-start gap-3">
            <span className="flex size-10 items-center justify-center rounded-lg border bg-muted">
              <UserPlus className="size-5" aria-hidden />
            </span>
            <div className="flex flex-col gap-1 text-left">
              <DialogTitle>Invite a platform admin</DialogTitle>
              <DialogDescription>They join as staff: they see every organization&apos;s plan, usage, limits and the audit log, and can post status incidents.</DialogDescription>
            </div>
          </DialogHeader>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="invite-name">Name</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <UserRound aria-hidden />
                </InputGroupAddon>
                <InputGroupInput id="invite-name" autoFocus placeholder="Asha Rao" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
              </InputGroup>
            </Field>
            <Field>
              <FieldLabel htmlFor="invite-email">Work email</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <Mail aria-hidden />
                </InputGroupAddon>
                <InputGroupInput id="invite-email" type="email" placeholder="asha@company.com" maxLength={320} value={email} onChange={(e) => setEmail(e.target.value)} />
              </InputGroup>
              <FieldDescription>They sign in with this email. You choose what else they can change under Permissions.</FieldDescription>
            </Field>
          </FieldGroup>
          <ol className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-4 text-sm">
            {INVITE_STEPS.map((step, i) => (
              <li key={step} className="flex gap-3">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full border bg-background text-[0.65rem] font-semibold tabular-nums">{i + 1}</span>
                <span className="text-muted-foreground">{step}</span>
              </li>
            ))}
          </ol>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !valid}>
              {busy ? <Spinner /> : <LinkIcon aria-hidden />} Create setup link
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LinkDialog({ shown, onClose }: { shown: { email: string; link: PlatformEnrollmentLink } | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    shown &&
    navigator.clipboard.writeText(shown.link.url).then(() => {
      setCopied(true);
      toast.success("Link copied");
    });
  return (
    <Dialog
      open={shown !== null}
      onOpenChange={(o) => {
        if (o) return;
        setCopied(false);
        onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="items-start gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-success/10 text-success">
            <CircleCheck className="size-5" aria-hidden />
          </span>
          <div className="flex flex-col gap-1 text-left">
            <DialogTitle>Setup link for {shown?.email}</DialogTitle>
            <DialogDescription>Send it over a channel you trust, like a direct message. Anyone with the link can set up this account.</DialogDescription>
          </div>
        </DialogHeader>
        <InputGroup>
          <InputGroupAddon>
            <LinkIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput readOnly aria-label="Setup link" className="font-mono text-xs" value={shown?.link.url ?? ""} onFocus={(e) => e.target.select()} />
          <InputGroupAddon align="inline-end">
            <InputGroupButton size="xs" onClick={copy}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <Alert>
          <Clock aria-hidden />
          <AlertTitle>Works once, until {shown && new Date(shown.link.expiresAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</AlertTitle>
          <AlertDescription>It is not shown again. If it expires, reset their 2FA from the admin&apos;s menu to get a new one.</AlertDescription>
        </Alert>
        <DialogFooter>
          <Button
            onClick={() => {
              setCopied(false);
              onClose();
            }}
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
