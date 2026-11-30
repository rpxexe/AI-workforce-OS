"use client";

// Phase 19: one organization as platform admins see it: plan, limits with use, counts, recent failures, Clerk members, provider
// connection names and hints, and the actions (suspend/reinstate, custom limits, delete). Never messages, memory, documents or secrets.
import { LIMIT_KEYS, LIMIT_LABELS, PLANS, type LimitKey, type OrganizationHealth, type PlatformOrganizationDetail } from "@workforce/shared";
import { ArrowLeft, Ban, CircleCheck, Gauge, RotateCcw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { RelativeTime } from "@/components/customers/meta";
import { AuditTable } from "@/components/platform/audit-table";
import { ErrorState, LoadingState, PageHeader, StatTile } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { useApi, useApiQuery } from "@/lib/api";

const HEALTH: Record<OrganizationHealth, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  healthy: { label: "Healthy", variant: "secondary" },
  issues: { label: "Failures this week", variant: "outline" },
  inactive: { label: "Inactive 30+ days", variant: "outline" },
  suspended: { label: "Suspended", variant: "destructive" },
};

const value = (key: LimitKey, n: number) => (key === "aiUsageUsd" ? `$${n.toFixed(2)}` : Number.isInteger(n) ? n.toLocaleString() : n.toFixed(1));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export default function PlatformOrganizationPage() {
  const { id } = useParams<{ id: string }>();
  const path = `/platform/organizations/${encodeURIComponent(id)}`;
  const { data, error, reload } = useApiQuery<PlatformOrganizationDetail>(path);
  const [dialog, setDialog] = useState<"suspend" | "limits" | "delete" | null>(null);
  const api = useApi();

  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <LoadingState />;
  const close = () => setDialog(null);
  const done = () => {
    close();
    reload();
  };

  return (
    <div className="flex flex-col gap-6">
      <Button variant="ghost" size="sm" asChild className="self-start">
        <Link href="/platform">
          <ArrowLeft aria-hidden /> Organizations
        </Link>
      </Button>
      <PageHeader title={data.name} description={`${data.id} · created ${day(data.createdAt)}`}>
        <Badge variant={HEALTH[data.health].variant}>{HEALTH[data.health].label}</Badge>
        <Button variant="outline" onClick={() => setDialog("limits")}>
          <Gauge aria-hidden /> Custom limits
        </Button>
        {data.suspended ? (
          <Button variant="outline" onClick={() => api(`${path}/reinstate`, { method: "POST", toast: "Organization reinstated" }).then(reload, () => {})}>
            <RotateCcw aria-hidden /> Reinstate
          </Button>
        ) : (
          <Button variant="outline" onClick={() => setDialog("suspend")}>
            <Ban aria-hidden /> Suspend
          </Button>
        )}
        <Button variant="destructive" onClick={() => setDialog("delete")}>
          <Trash2 aria-hidden /> Delete
        </Button>
      </PageHeader>

      {data.suspended && (
        <Alert variant="destructive">
          <Ban aria-hidden />
          <AlertTitle>Suspended {data.suspendedAt && day(data.suspendedAt)}</AlertTitle>
          <AlertDescription>
            {data.suspendedReason} Members and API keys can still read; every write and every AI answer on every channel is refused.
          </AlertDescription>
        </Alert>
      )}

      <section aria-label="Summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Plan" value={PLANS[data.plan].name} hint={`Subscription ${data.billingStatus}${data.billing.cancelAtPeriodEnd ? ", cancels at period end" : ""}`} />
        <StatTile label="AI employees" value={data.employees} hint={`${data.workspaces} workspace${data.workspaces === 1 ? "" : "s"}`} />
        <StatTile label="Conversations" value={data.counts.conversations.toLocaleString()} hint={`${data.counts.customers.toLocaleString()} customers`} />
        <StatTile label="Last activity" value={data.lastActivityAt ? <RelativeTime iso={data.lastActivityAt} /> : "None"} hint="Newest conversation update" />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Limits this period</CardTitle>
          <CardDescription>
            {day(data.billing.periodStart)} to {day(data.billing.periodEnd)}.{" "}
            {data.limitsEnforced ? "Enforced." : "Not enforced on this server: billing is off, so limits (custom ones too) only show here."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {data.limits.map((l) => {
            const share = l.limit > 0 ? Math.min(1, l.used / l.limit) : 1;
            return (
              <div key={l.key} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2">
                    {l.label}
                    {l.custom && <Badge variant="outline">Custom</Badge>}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {value(l.key, l.used)} / {value(l.key, l.limit)}
                  </span>
                </div>
                <Progress
                  value={share * 100}
                  aria-label={`${l.label} used`}
                  className={share >= 1 ? "*:data-[slot=progress-indicator]:bg-destructive" : share >= 0.8 ? "*:data-[slot=progress-indicator]:bg-warning" : ""}
                />
              </div>
            );
          })}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Usage</CardTitle>
            <CardDescription>Totals only.</CardDescription>
          </CardHeader>
          <CardContent>
            <Counts
              rows={[
                ["Knowledge documents", data.counts.knowledgeDocuments],
                ["Calls", data.counts.calls],
                ["Workflows", data.counts.workflows],
                ["Channels", data.counts.channels],
                ["Active API keys", data.counts.apiKeys],
                ["Marketplace listings", data.counts.marketplaceListings],
              ]}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Failures, last 7 days</CardTitle>
            <CardDescription>{Object.values(data.failures).some((n) => n > 0) ? "Something failed this week." : "Nothing failed this week."}</CardDescription>
          </CardHeader>
          <CardContent>
            <Counts
              rows={[
                ["Document processing", data.failures.documents],
                ["Tool calls", data.failures.toolCalls],
                ["Workflow runs", data.failures.workflowRuns],
                ["Webhook deliveries", data.failures.webhookDeliveries],
                ["Evaluations", data.failures.evaluations],
              ]}
            />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Members</CardTitle>
            <CardDescription>From Clerk.</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {data.members === null ? (
              <span className="text-muted-foreground">Clerk could not be asked.</span>
            ) : data.members.length === 0 ? (
              <span className="text-muted-foreground">No members.</span>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.members.map((m, i) => (
                  <li key={`${m.email}-${i}`} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{m.name ?? m.email ?? "Unknown"}</span>
                      {m.name && m.email && <span className="truncate text-xs text-muted-foreground">{m.email}</span>}
                    </span>
                    <Badge variant="outline">{m.role.replace(/^org:/, "")}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Provider connections</CardTitle>
            <CardDescription>Names and the last characters of each key; never the keys.</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {data.providers.length === 0 ? (
              <span className="text-muted-foreground">None: the platform&apos;s own providers are used.</span>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.providers.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">
                        {p.name} {p.isDefault && <Badge variant="secondary">Default</Badge>}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {p.type} · {p.providerId}
                        {Object.values(p.hints).length > 0 && ` · ${Object.values(p.hints).join(", ")}`}
                      </span>
                    </span>
                    {p.status !== "active" && <Badge variant="outline">{p.status}</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="gap-0 pb-0">
        <CardHeader className="pb-4">
          <CardTitle>Platform activity</CardTitle>
          <CardDescription>What platform admins did to this organization.</CardDescription>
        </CardHeader>
        {data.audit.length ? <AuditTable rows={data.audit} /> : <CardContent className="pb-6 text-sm text-muted-foreground">Nothing yet.</CardContent>}
      </Card>

      <SuspendDialog open={dialog === "suspend"} path={path} onClose={close} onDone={done} />
      <LimitsDialog open={dialog === "limits"} path={path} data={data} onClose={close} onDone={done} />
      <DeleteDialog open={dialog === "delete"} path={path} data={data} onClose={close} />
    </div>
  );
}

function Counts({ rows }: { rows: [string, number][] }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
      {rows.map(([label, n]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right tabular-nums">{n.toLocaleString()}</dd>
        </div>
      ))}
    </dl>
  );
}

type DialogProps = { open: boolean; path: string; onClose: () => void; onDone: () => void };

function SuspendDialog({ open, path, onClose, onDone }: DialogProps) {
  const api = useApi();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api(`${path}/suspend`, { method: "POST", body: { reason }, toast: "Organization suspended" });
      setReason("");
      onDone();
    } catch {
      // the toast says why
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Suspend this organization?</DialogTitle>
          <DialogDescription>Its members, API keys, channels, calls and workflow hooks are refused until it is reinstated. Nothing is deleted.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="suspend-reason">Reason</FieldLabel>
          <Textarea id="suspend-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Unpaid invoices since March" />
          <FieldDescription>Kept in the platform activity log.</FieldDescription>
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={busy || !reason.trim()} onClick={submit}>
            Suspend
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LimitsDialog({ open, path, data, onClose, onDone }: DialogProps & { data: PlatformOrganizationDetail }) {
  const api = useApi();
  const initial = () => Object.fromEntries(data.limits.filter((l) => l.custom).map((l) => [l.key, String(l.limit)])) as Partial<Record<LimitKey, string>>;
  const [values, setValues] = useState(initial);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const limits = Object.fromEntries(LIMIT_KEYS.map((k) => [k, values[k]?.trim() ? Number(values[k]) : null]));
      await api(`${path}/limits`, { method: "PUT", body: { overrides: limits }, toast: "Limits saved" });
      onDone();
    } catch {
      // the toast says why
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setValues(initial()) : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Custom limits</DialogTitle>
          <DialogDescription>A value replaces the {PLANS[data.plan].name} plan&apos;s limit for this organization. Leave a field empty to follow the plan.</DialogDescription>
        </DialogHeader>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          {LIMIT_KEYS.map((k) => (
            <Field key={k}>
              <FieldLabel htmlFor={`limit-${k}`}>{LIMIT_LABELS[k]}</FieldLabel>
              <Input
                id={`limit-${k}`}
                type="number"
                min={0}
                step={k === "aiUsageUsd" || k === "storageMb" ? "any" : 1}
                inputMode="decimal"
                value={values[k] ?? ""}
                placeholder={`Plan: ${PLANS[data.plan].limits[k]}`}
                onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
              />
            </Field>
          ))}
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={submit}>
            <CircleCheck aria-hidden /> Save limits
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ open, path, data, onClose }: Omit<DialogProps, "onDone"> & { data: PlatformOrganizationDetail }) {
  const api = useApi();
  const router = useRouter();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api(path, {
        method: "DELETE",
        body: { confirmName: confirm },
        toast: { success: "Deleted in Clerk", description: "Its data here is removed when Clerk's webhook arrives, usually within seconds." },
      });
      router.push("/platform");
    } catch {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {data.name}?</DialogTitle>
          <DialogDescription>
            This deletes the organization in Clerk; Clerk&apos;s webhook then deletes every row it owns here: employees, conversations, customers, knowledge,
            workflows, usage and invoices.
            It cannot be undone. An organization with an active subscription must have it cancelled in Stripe first.
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="delete-confirm">Type the organization&apos;s name to confirm</FieldLabel>
          <Input id="delete-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={data.name} autoComplete="off" />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={busy || confirm.trim() !== data.name} onClick={submit}>
            <Trash2 aria-hidden /> Delete permanently
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
