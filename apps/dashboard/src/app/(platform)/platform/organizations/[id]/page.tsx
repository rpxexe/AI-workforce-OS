"use client";

// Phase 19: one organization as platform admins see it: plan, limits with use, counts, recent failures, members, provider
// connection names and hints, and the actions (suspend/reinstate, custom limits, delete). Never messages, memory, documents or secrets.
import { LIMIT_KEYS, LIMIT_LABELS, PLANS, type LimitKey, type OrganizationHealth, type PlatformOrganizationDetail } from "@workforce/shared";
import {
  Activity,
  ArrowLeft,
  Ban,
  Bot,
  BookOpen,
  CalendarClock,
  CircleCheck,
  Copy,
  CreditCard,
  EllipsisVertical,
  FileWarning,
  Gauge,
  History,
  KeyRound,
  LayoutGrid,
  MessagesSquare,
  Phone,
  Plug,
  RadioTower,
  RotateCcw,
  ShieldCheck,
  Store,
  Trash2,
  Users,
  Webhook,
  Workflow,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { toast } from "sonner";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { RelativeTime } from "@/components/customers/meta";
import { usePlatformAccess } from "@/components/platform/access";
import { AuditLog } from "@/components/platform/audit-table";
import { count, PlanBadge, PlatformAvatar, usd } from "@/components/platform/meta";
import { EmptyState, ErrorState, StatTile } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useApi, useApiQuery } from "@/lib/api";
import { cn } from "@/lib/utils";

const HEALTH: Record<OrganizationHealth, { label: string; className: string; icon: LucideIcon }> = {
  healthy: { label: "Healthy", className: "border-success/40 text-success", icon: CircleCheck },
  issues: { label: "Failures this week", className: "border-warning/40 text-warning", icon: FileWarning },
  inactive: { label: "Inactive 30+ days", className: "text-muted-foreground", icon: CalendarClock },
  suspended: { label: "Suspended", className: "border-destructive/40 text-destructive", icon: Ban },
};

const value = (key: LimitKey, n: number) => (key === "aiUsageUsd" ? usd(n) : Number.isInteger(n) ? n.toLocaleString() : n.toFixed(1));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const shareOf = (used: number, limit: number) => (limit > 0 ? Math.min(1, used / limit) : 1);
const barTone = (share: number) => (share >= 1 ? "*:data-[slot=progress-indicator]:bg-destructive" : share >= 0.8 ? "*:data-[slot=progress-indicator]:bg-warning" : "");

// Stands in for the real organization so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: PlatformOrganizationDetail = {
  id: "org_sample",
  name: "Sample organization",
  createdAt: "2026-01-01T00:00:00.000Z",
  status: "ACTIVE",
  suspended: false,
  plan: "starter",
  billingStatus: "active",
  employees: 3,
  workspaces: 2,
  conversations30d: 120,
  billedUsd: 12.5,
  lastActivityAt: "2026-01-01T00:00:00.000Z",
  suspendedAt: null,
  suspendedReason: null,
  suspendedBy: null,
  health: "healthy",
  billing: { stripeCustomer: true, subscription: true, periodStart: "2026-01-01T00:00:00.000Z", periodEnd: "2026-02-01T00:00:00.000Z", cancelAtPeriodEnd: false },
  limitsEnforced: true,
  limits: LIMIT_KEYS.map((key) => ({ key, label: LIMIT_LABELS[key], used: 10, limit: 100, planLimit: 100, custom: false })),
  overrides: {},
  workspaceList: [
    { id: "w1", name: "Default", employees: 2, conversations: 80 },
    { id: "w2", name: "Support", employees: 1, conversations: 40 },
  ],
  counts: { conversations: 1200, customers: 300, knowledgeDocuments: 12, calls: 40, workflows: 3, channels: 2, apiKeys: 1, webhookEndpoints: 1, marketplaceListings: 0 },
  failures: { documents: 0, toolCalls: 0, workflowRuns: 0, webhookDeliveries: 0, evaluations: 0 },
  members: [{ name: "Sample person", email: "person@example.com", role: "org:admin" }],
  providers: [],
  audit: [],
};

export default function PlatformOrganizationPage() {
  const { id } = useParams<{ id: string }>();
  const path = `/platform/organizations/${encodeURIComponent(id)}`;
  const { data, error, reload } = useApiQuery<PlatformOrganizationDetail>(path);
  const [dialog, setDialog] = useState<"suspend" | "limits" | "delete" | null>(null);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const api = useApi();

  const close = () => setDialog(null);
  const done = () => {
    close();
    reload();
  };
  const reinstate = (name: string) =>
    setConfirm({
      title: `Reinstate ${name}?`,
      description: "Its members, API keys, channels and AI employees work again at once.",
      confirmLabel: "Reinstate",
      onConfirm: () => {
        setConfirm(null);
        api(`${path}/reinstate`, { method: "POST", toast: "Organization reinstated" }).then(reload, () => {});
      },
    });

  return (
    <div className="flex flex-col gap-6">
      <Button variant="ghost" size="sm" asChild className="-ml-2 self-start text-muted-foreground">
        <Link href="/platform/organizations">
          <ArrowLeft aria-hidden /> Organizations
        </Link>
      </Button>
      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="platform-organization" label="Loading organization">
          {(data) => (
            <div className="flex flex-col gap-6">
              <Header data={data} onLimits={() => setDialog("limits")} onSuspend={() => setDialog("suspend")} onReinstate={() => reinstate(data.name)} onDelete={() => setDialog("delete")} />

              {data.suspended && (
                <Alert variant="destructive">
                  <Ban aria-hidden />
                  <AlertTitle>Suspended {data.suspendedAt && day(data.suspendedAt)}</AlertTitle>
                  <AlertDescription>
                    {data.suspendedReason} Members and API keys can still read; every write and every AI answer on every channel is refused.
                  </AlertDescription>
                </Alert>
              )}

              <Tabs defaultValue="overview">
                <TabsList className="max-w-full overflow-x-auto">
                  <TabsTrigger value="overview">
                    <LayoutGrid aria-hidden /> Overview
                  </TabsTrigger>
                  <TabsTrigger value="members">
                    <Users aria-hidden /> Members
                    {data.members && <span className="text-muted-foreground tabular-nums">{data.members.length}</span>}
                  </TabsTrigger>
                  <TabsTrigger value="usage">
                    <Gauge aria-hidden /> Usage &amp; limits
                  </TabsTrigger>
                  <TabsTrigger value="providers">
                    <Plug aria-hidden /> Providers
                    <span className="text-muted-foreground tabular-nums">{data.providers.length}</span>
                  </TabsTrigger>
                  <TabsTrigger value="audit">
                    <History aria-hidden /> Audit
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="overview" className="mt-4">
                  <Overview data={data} />
                </TabsContent>
                <TabsContent value="members" className="mt-4">
                  <Members members={data.members} />
                </TabsContent>
                <TabsContent value="usage" className="mt-4">
                  <UsageLimits data={data} onEdit={() => setDialog("limits")} />
                </TabsContent>
                <TabsContent value="providers" className="mt-4">
                  <Providers providers={data.providers} />
                </TabsContent>
                <TabsContent value="audit" className="mt-4">
                  <AuditLog organizationId={data.id} />
                </TabsContent>
              </Tabs>

              <SuspendDialog open={dialog === "suspend"} path={path} onClose={close} onDone={done} />
              <LimitsSheet open={dialog === "limits"} path={path} data={data} onClose={close} onDone={done} />
              <DeleteDialog open={dialog === "delete"} path={path} data={data} onClose={close} />
            </div>
          )}
        </Skullet>
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

/** Who the organization is (avatar, name, plan, health, id) and what can be done to it. */
function Header({ data, onLimits, onSuspend, onReinstate, onDelete }: { data: PlatformOrganizationDetail; onLimits: () => void; onSuspend: () => void; onReinstate: () => void; onDelete: () => void }) {
  const { owner, can } = usePlatformAccess();
  const health = HEALTH[data.health];
  const copy = () => navigator.clipboard.writeText(data.id).then(() => toast.success("Organization id copied"));
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-center gap-4">
        <PlatformAvatar name={data.name} kind="organization" className="size-14 text-base" />
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="truncate text-xl font-semibold tracking-tight">{data.name}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <PlanBadge plan={data.plan} />
            <Badge variant="outline" className={health.className}>
              <health.icon aria-hidden /> {health.label}
            </Badge>
            <Button variant="ghost" size="sm" className="h-6 gap-1 px-1.5 font-mono text-xs text-muted-foreground" onClick={copy} aria-label="Copy organization id">
              {data.id}
              <Copy aria-hidden />
            </Button>
            <span>· created {day(data.createdAt)}</span>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {can("limits") && (
          <Button variant="outline" onClick={onLimits}>
            <Gauge aria-hidden /> Edit limits
          </Button>
        )}
        {!can("suspend") ? null : data.suspended ? (
          <Button onClick={onReinstate}>
            <RotateCcw aria-hidden /> Reinstate
          </Button>
        ) : (
          <Button variant="destructive-soft" onClick={onSuspend}>
            <Ban aria-hidden /> Suspend
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label="More actions">
              <EllipsisVertical aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={copy}>
              <Copy aria-hidden /> Copy organization id
            </DropdownMenuItem>
            {owner && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                  <Trash2 aria-hidden /> Delete organization
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

function Overview({ data }: { data: PlatformOrganizationDetail }) {
  const failures: { label: string; n: number; icon: LucideIcon }[] = [
    { label: "Document processing", n: data.failures.documents, icon: BookOpen },
    { label: "Tool calls", n: data.failures.toolCalls, icon: Wrench },
    { label: "Workflow runs", n: data.failures.workflowRuns, icon: Workflow },
    { label: "Webhook deliveries", n: data.failures.webhookDeliveries, icon: Webhook },
    { label: "Evaluations", n: data.failures.evaluations, icon: ShieldCheck },
  ];
  const failing = failures.filter((f) => f.n > 0);
  const busiest = Math.max(1, ...data.workspaceList.map((w) => w.conversations));
  const closest = [...data.limits].sort((a, b) => shareOf(b.used, b.limit) - shareOf(a.used, a.limit))[0];

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="AI employees" icon={Bot} value={count(data.employees)} hint={`${data.workspaces} ${data.workspaces === 1 ? "workspace" : "workspaces"}`} />
        <StatTile label="Conversations, 30 days" icon={MessagesSquare} value={count(data.conversations30d)} hint={`${count(data.counts.conversations)} all time · ${count(data.counts.customers)} customers`} />
        <StatTile label="Billed this period" icon={CreditCard} value={usd(data.billedUsd)} hint={`${day(data.billing.periodStart)} to ${day(data.billing.periodEnd)}`} />
        <StatTile label="Last activity" icon={Activity} value={data.lastActivityAt ? <RelativeTime iso={data.lastActivityAt} /> : "None"} hint="Newest conversation update" />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Workspaces</CardTitle>
            <CardDescription>Conversations per workspace, all time.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.workspaceList.length === 0 ? (
              <EmptyState icon={LayoutGrid} title="No workspaces" description="Created on the organization's first sign-in." />
            ) : (
              <ul className="flex flex-col gap-4">
                {data.workspaceList.map((w) => (
                  <li key={w.id} className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium">{w.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {w.employees} {w.employees === 1 ? "employee" : "employees"}
                        </span>
                      </span>
                      <span className="tabular-nums text-muted-foreground">{count(w.conversations)}</span>
                    </div>
                    <Progress value={(w.conversations / busiest) * 100} className="h-1.5" aria-label={`${w.name}: conversations`} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Billing</CardTitle>
            <CardDescription>{PLANS[data.plan].name} plan</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2">
              <dt className="text-muted-foreground">Subscription</dt>
              <dd className="text-right">{data.billing.subscription ? data.billingStatus.replace(/_/g, " ") : "None (Free)"}</dd>
              <dt className="text-muted-foreground">Stripe customer</dt>
              <dd className="text-right">{data.billing.stripeCustomer ? "Yes" : "No"}</dd>
              <dt className="text-muted-foreground">Renews</dt>
              <dd className="text-right">{data.billing.cancelAtPeriodEnd ? "Cancels at period end" : day(data.billing.periodEnd)}</dd>
            </dl>
            {closest && (
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between gap-2">
                  <span>{closest.label}</span>
                  <span className="tabular-nums text-muted-foreground">{Math.round(shareOf(closest.used, closest.limit) * 100)}% used</span>
                </div>
                <Progress value={shareOf(closest.used, closest.limit) * 100} className={cn("h-2", barTone(shareOf(closest.used, closest.limit)))} aria-label={`${closest.label} used`} />
                <span className="text-xs text-muted-foreground">The limit closest to running out.</span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Failures, last 7 days</CardTitle>
          <CardDescription>{failing.length ? `${failing.length} ${failing.length === 1 ? "area has" : "areas have"} failures this week.` : "Nothing failed this week."}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {failures.map(({ label, n, icon: Icon }) => (
              <Item key={label} variant="outline" size="sm">
                <ItemMedia variant="icon">
                  <Icon className={n > 0 ? "text-destructive" : "text-muted-foreground"} aria-hidden />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle className="tabular-nums">{count(n)}</ItemTitle>
                  <ItemDescription className="truncate">{label}</ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Members({ members }: { members: PlatformOrganizationDetail["members"] }) {
  if (members.length === 0) return <EmptyState icon={Users} title="No members" description="Nobody belongs to this organization." />;
  return (
    <Card className="gap-0 py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Member</TableHead>
            <TableHead className="text-right">Role</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((m, i) => {
            const name = m.name || m.email;
            const role = m.role;
            return (
              <TableRow key={`${m.email}-${i}`}>
                <TableCell>
                  <span className="flex min-w-0 items-center gap-3">
                    <PlatformAvatar name={name} kind="person" />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{name}</span>
                      {m.name && m.email && <span className="truncate text-xs text-muted-foreground">{m.email}</span>}
                    </span>
                  </span>
                </TableCell>
                <TableCell className="text-right">
                  <Badge variant={role !== "member" ? "secondary" : "outline"}>{role}</Badge>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

const TOTALS: { key: keyof PlatformOrganizationDetail["counts"]; label: string; icon: LucideIcon }[] = [
  { key: "knowledgeDocuments", label: "Knowledge documents", icon: BookOpen },
  { key: "calls", label: "Calls", icon: Phone },
  { key: "workflows", label: "Workflows", icon: Workflow },
  { key: "channels", label: "Channels", icon: RadioTower },
  { key: "apiKeys", label: "Active API keys", icon: KeyRound },
  { key: "webhookEndpoints", label: "Webhook endpoints", icon: Webhook },
  { key: "marketplaceListings", label: "Marketplace listings", icon: Store },
  { key: "customers", label: "Customers", icon: Users },
];

function UsageLimits({ data, onEdit }: { data: PlatformOrganizationDetail; onEdit: () => void }) {
  const { can } = usePlatformAccess();
  return (
    <div className="flex flex-col gap-4">
      {!data.limitsEnforced && (
        <Alert>
          <Gauge aria-hidden />
          <AlertTitle>Limits are not enforced on this server</AlertTitle>
          <AlertDescription>Billing is off, so limits (custom ones too) only show here.</AlertDescription>
        </Alert>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Limits this period</CardTitle>
          <CardDescription>
            {day(data.billing.periodStart)} to {day(data.billing.periodEnd)} · {usd(data.billedUsd)} billed so far
          </CardDescription>
          <CardAction>
            {can("limits") && (
              <Button variant="outline" size="sm" onClick={onEdit}>
                <Gauge aria-hidden /> Edit limits
              </Button>
            )}
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.limits.map((l) => {
            const share = shareOf(l.used, l.limit);
            return (
              <Item key={l.key} variant="outline" className="flex-col items-stretch gap-2">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2 font-medium">
                    {l.label}
                    {l.custom && <Badge variant="secondary">Custom</Badge>}
                  </span>
                  <span className={cn("text-xs tabular-nums", share >= 1 ? "text-destructive" : share >= 0.8 ? "text-warning" : "text-muted-foreground")}>{Math.round(share * 100)}%</span>
                </div>
                <Progress value={share * 100} aria-label={`${l.label} used`} className={cn("h-2", barTone(share))} />
                <div className="flex justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                  <span>{value(l.key, l.used)} used</span>
                  <span>
                    of {value(l.key, l.limit)}
                    {l.custom && ` (plan ${value(l.key, l.planLimit)})`}
                  </span>
                </div>
              </Item>
            );
          })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Totals</CardTitle>
          <CardDescription>All time. Counts only, never contents.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {TOTALS.map(({ key, label, icon: Icon }) => (
            <Item key={key} variant="muted" size="sm">
              <ItemMedia variant="icon">
                <Icon aria-hidden />
              </ItemMedia>
              <ItemContent>
                <ItemTitle className="tabular-nums">{count(data.counts[key])}</ItemTitle>
                <ItemDescription className="truncate">{label}</ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function Providers({ providers }: { providers: PlatformOrganizationDetail["providers"] }) {
  if (providers.length === 0) return <EmptyState icon={Plug} title="No provider connections" description="This organization uses the platform's own providers." />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Provider connections</CardTitle>
        <CardDescription>Names and the last characters of each key; never the keys.</CardDescription>
      </CardHeader>
      <CardContent>
        <ItemGroup className="gap-2">
          {providers.map((p) => (
            <Item key={p.id} variant="outline" size="sm">
              <ItemMedia variant="icon">
                <Plug aria-hidden />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>
                  {p.name}
                  {p.isDefault && <Badge variant="secondary">Default</Badge>}
                </ItemTitle>
                <ItemDescription>
                  <span className="uppercase">{p.type}</span> · {p.providerId}
                  {Object.entries(p.hints).map(([k, v]) => (
                    <span key={k} className="font-mono">
                      {" "}
                      · {k} {v}
                    </span>
                  ))}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Badge variant="outline" className={p.status === "active" ? "border-success/40 text-success" : "text-muted-foreground"}>
                  {p.status}
                </Badge>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      </CardContent>
    </Card>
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
          <FieldDescription>Kept in the platform audit log.</FieldDescription>
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive-soft" disabled={busy || !reason.trim()} onClick={submit}>
            <Ban aria-hidden /> Suspend
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LimitsSheet({ open, path, data, onClose, onDone }: DialogProps & { data: PlatformOrganizationDetail }) {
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
    <Sheet open={open} onOpenChange={(o) => (o ? setValues(initial()) : onClose())}>
      <SheetContent className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Edit limits</SheetTitle>
          <SheetDescription>A value replaces the {PLANS[data.plan].name} plan&apos;s limit for this organization. Leave a field empty to follow the plan.</SheetDescription>
        </SheetHeader>
        <FieldGroup className="px-4">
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
        <SheetFooter>
          <Button disabled={busy} onClick={submit}>
            <CircleCheck aria-hidden /> Save limits
          </Button>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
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
        toast: `${data.name} deleted`,
      });
      router.push("/platform/organizations");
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
            This deletes the organization and everything it owns: employees, conversations, customers, knowledge,
            workflows, usage and invoices. It cannot be undone. An organization with an active subscription must have it cancelled in Stripe first.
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
          <Button variant="destructive-soft" disabled={busy || confirm.trim() !== data.name} onClick={submit}>
            <Trash2 aria-hidden /> Delete permanently
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
