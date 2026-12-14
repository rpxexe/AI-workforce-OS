"use client";

import type { CreateDemoLink, DemoLinkInfo } from "@workforce/shared";
import { Check, Copy, Link2, Plus } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApi, useApiQuery } from "@/lib/api";

const day = (iso: string) => new Date(iso).toLocaleDateString("en", { dateStyle: "medium" });

const stateOf = (l: DemoLinkInfo) => (l.revokedAt ? "Revoked" : l.expiresAt && new Date(l.expiresAt) <= new Date() ? "Expired" : "Active");

/** Share demo: public pages where anyone can chat with (and call) the published employee. */
export function EmployeeDemoLinks({ workspaceId, employeeId, canEdit }: { workspaceId: string; employeeId: string; canEdit: boolean }) {
  const api = useApi();
  const path = `/workspaces/${workspaceId}/employees/${employeeId}/demo-links`;
  const links = useApiQuery<DemoLinkInfo[]>(path);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  if (links.error) return <p className="text-sm text-destructive">{links.error.message}</p>;
  if (!links.data) return <Skeleton className="h-24 w-full" />;

  const copy = (l: DemoLinkInfo) =>
    void navigator.clipboard.writeText(l.url).then(() => {
      setCopied(l.id);
      setTimeout(() => setCopied(null), 1500);
    });
  const revoke = (l: DemoLinkInfo) =>
    setConfirm({
      title: `Revoke "${l.label}"?`,
      description: "The page stops working at once for everyone who has the link. Its conversations are kept.",
      confirmLabel: "Revoke link",
      onConfirm: () => void api(`${path}/${l.id}`, { method: "DELETE", toast: "Link revoked" }).then(links.reload, () => {}),
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          A page anyone can open to chat with, and call, the published version. Each link is limited per day and can expire.
        </p>
        {canEdit && <CreateDialog path={path} onCreated={links.reload} />}
      </div>
      {links.data.length === 0 ? (
        <EmptyState icon={Link2} title="No demo links yet" description="Create one to let prospects try this employee without signing up." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Label</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Calls</TableHead>
              <TableHead>Expires</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {links.data.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="font-medium">{l.label}</TableCell>
                <TableCell>
                  <Badge variant={stateOf(l) === "Active" ? "default" : "secondary"}>{stateOf(l)}</Badge>
                </TableCell>
                <TableCell>{l.voice ? "On" : "Off"}</TableCell>
                <TableCell>{l.expiresAt ? day(l.expiresAt) : "Never"}</TableCell>
                <TableCell className="text-right">
                  <Button type="button" size="sm" variant="ghost" onClick={() => copy(l)} aria-label={`Copy link for ${l.label}`}>
                    {copied === l.id ? <Check aria-hidden /> : <Copy aria-hidden />}
                    {copied === l.id ? "Copied" : "Copy"}
                  </Button>
                  {canEdit && stateOf(l) === "Active" && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => revoke(l)}>
                      Revoke
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

function CreateDialog({ path, onCreated }: { path: string; onCreated: () => void }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [voice, setVoice] = useState(true);
  const [expires, setExpires] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    const body: CreateDemoLink = { label: label.trim(), voice, ...(expires && { expiresAt: `${expires}T23:59:59.000Z` }) };
    try {
      await api(path, { method: "POST", body, toast: "Demo link created" });
      setOpen(false);
      setLabel("");
      setExpires("");
      onCreated();
    } catch {
      // The toast says why.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm">
          <Plus aria-hidden /> New link
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New demo link</DialogTitle>
          <DialogDescription>Anyone with the link can chat with this employee. Up to 50 conversations and 30 call minutes a day.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="demo-label" className="text-xs">
              Label
            </Label>
            <Input id="demo-label" value={label} maxLength={80} placeholder="Website, Acme pitch" onChange={(e) => setLabel(e.target.value)} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="demo-voice" className="text-sm">
              Allow calls from the browser
            </Label>
            <Switch id="demo-voice" checked={voice} onCheckedChange={setVoice} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="demo-expires" className="text-xs">
              Expires after (optional)
            </Label>
            <Input id="demo-expires" type="date" value={expires} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setExpires(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Cancel
            </Button>
          </DialogClose>
          <Button type="button" disabled={busy || !label.trim()} onClick={() => void create()}>
            Create link
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
