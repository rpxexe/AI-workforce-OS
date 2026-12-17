"use client";

import { LIMIT_KEYS, LIMIT_LABELS, PLAN_IDS, PLANS, USAGE_KIND_LABELS, USAGE_KINDS, type BillingOverview, type LimitUsage, type PlanId, type UsageEventPage, type UsageKind, type UsageSummary } from "@workforce/shared";
import { useSearchParams } from "next/navigation";
import { CalendarClock, Check, CreditCard, Cpu, DollarSign, ExternalLink, FileText, Gauge, IndianRupee, Info, MessageSquare, MessagesSquare, Phone, Receipt, Workflow, Wrench, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { createContext, Suspense, use, useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { Receipts, Statement, WalletBalance } from "@/components/billing/wallet";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { EmptyState, ErrorState, PageHeader, StatTile } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApi, useApiQuery, type ToastOption } from "@/lib/api";
import { rupees } from "@/lib/receipt";
import { usePageTab } from "@/lib/tabs";
import { cn } from "@/lib/utils";
import { useIsAdmin } from "@/lib/workspace";
import { TablePager, useCursorPaged } from "@/components/table-pager";

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Usage is priced in dollars; with a wallet it is shown in the rupees taken for it, at today's rate. */
const Money = createContext(usd);
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
const amount = (cents: number, currency: string) => `${(cents / 100).toLocaleString("en-US", { style: "currency", currency: currency.toUpperCase() })}`;
const number = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));

// Stands in for the real data so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: BillingOverview = {
  stripe: true,
  enforced: true,
  plan: "starter",
  status: "active",
  period: { start: "2026-01-01T00:00:00.000Z", end: "2026-02-01T00:00:00.000Z" },
  cancelAtPeriodEnd: false,
  hasSubscription: true,
  limits: LIMIT_KEYS.map((key) => ({ key, label: LIMIT_LABELS[key], used: 40, limit: PLANS.starter.limits[key] })),
  usage: {
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-02-01T00:00:00.000Z",
    byKind: USAGE_KINDS.map((kind) => ({ kind, quantity: 1250, events: 320 })),
    amountUsd: 18.4,
    daily: Array.from({ length: 20 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), amountUsd: 0.5 + ((i * 7) % 10) / 10 })),
  },
  invoices: [],
  plans: PLAN_IDS.map((id) => ({ id, ...PLANS[id] })),
  wallet: null,
};


function Billing() {
  const { data, error, reload } = useApiQuery<BillingOverview>("/billing");
  const api = useApi();
  const isAdmin = useIsAdmin();
  const search = useSearchParams();
  const [busy, setBusy] = useState<string | null>(null);

  const go = async (key: string, path: string, toast: ToastOption, body?: unknown) => {
    setBusy(key);
    try {
      const { url } = await api<{ url: string | null }>(path, { method: "POST", body, toast });
      if (url) window.location.assign(url);
      else reload();
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(null);
    }
  };
  const [confirming, setConfirming] = useState<Confirmation | null>(null);
  const setPlan = async (plan: PlanId) => {
    setBusy(plan);
    try {
      await api("/billing/wallet/plan", { method: "POST", body: { plan }, toast: "Plan saved" });
      reload();
    } catch {
      // The toast in useApi shows why it failed, such as too little money in the wallet.
    } finally {
      setBusy(null);
    }
  };
  const choose = (plan: PlanId) => {
    const current = data && PLANS[data.plan];
    if (!data?.wallet || !current) return buy(plan);
    const next = PLANS[plan];
    const upgrade = next.monthlyInr > current.monthlyInr;
    setConfirming({
      title: plan === data.plan ? `Keep ${next.name}?` : `Switch to ${next.name}?`,
      description: upgrade
        ? `${rupees(next.monthlyInr)}${current.monthlyInr > 0 ? `, less the unused part of ${current.name},` : ""} is taken from the wallet now, then ${rupees(next.monthlyInr)} each month.`
        : plan === data.plan
          ? `The change is cancelled, and ${next.name} renews on ${date(data.period.end)}.`
          : `${current.name} stays until ${date(data.period.end)}. Then the limits of ${next.name} apply. Nothing is deleted.`,
      confirmLabel: upgrade ? `Pay and switch` : plan === data.plan ? `Keep ${next.name}` : `Switch to ${next.name}`,
      onConfirm: () => void setPlan(plan),
    });
  };
  const buy = (plan: PlanId) =>
    go(plan, "/billing/checkout", { loading: "Contacting Stripe…", success: `Switch to ${PLANS[plan].name} started` }, { plan });

  const rate = data?.wallet?.usdToInr;
  return (
    <Money value={rate ? (n) => rupees(n * rate) : usd}>
    <div className="flex flex-col gap-6">
      <PageHeader title="Billing" description="Your plan, what this period has used, invoices, and the limits that apply.">
        {data?.hasSubscription && isAdmin && (
          <Button variant="outline" disabled={busy !== null} onClick={() => go("portal", "/billing/portal", { loading: "Opening the billing portal…", success: "Billing portal opened" })}>
            Manage payment and invoices
          </Button>
        )}
      </PageHeader>

      {search.get("checkout") === "success" && (
        <Alert role="status">
          <AlertDescription>Thanks. Your plan updates here as soon as Stripe confirms the payment.</AlertDescription>
        </Alert>
      )}

      {error && !data ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="billing" label="Loading billing">
          {(data) => <BillingTabs data={data} isAdmin={isAdmin} busy={busy} choose={choose} reload={reload} />}
        </Skullet>
      )}
      <ConfirmDialog request={confirming} onClose={() => setConfirming(null)} />
    </div>
    </Money>
  );
}

// Recharts is large; the one chart on this page loads in its own bundle, after the numbers.
const SpendSpark = dynamic(() => import("@/components/billing/spend-chart").then((m) => m.SpendSpark), {
  ssr: false,
  loading: () => <div className="h-16" aria-hidden />,
});

const KIND_ICONS: Record<UsageKind, LucideIcon> = {
  conversation: MessagesSquare,
  message: MessageSquare,
  voice_minutes: Phone,
  tool_call: Wrench,
  workflow_run: Workflow,
  provider: Cpu,
};

/** Share of a limit used, 0..1 (a limit of 0 counts as full). */
const shareOf = (l: LimitUsage) => (l.limit > 0 ? Math.min(1, l.used / l.limit) : 1);
const limitValue = (l: LimitUsage, n: number) => (l.key === "aiUsageUsd" ? usd(n) : number(n));
/** Progress bar colour: amber from 80%, red at the limit. */
const toneClass = (share: number) =>
  share >= 1 ? "*:data-[slot=progress-indicator]:bg-destructive" : share >= 0.8 ? "*:data-[slot=progress-indicator]:bg-warning" : "";

/** Always-visible summary: the plan, what this period has billed, how much of the period is left, and the limit closest to running out. */
function Summary({ data }: { data: BillingOverview }) {
  const money = use(Money);
  const next = data.wallet?.nextPlan;
  const plan = data.plans.find((p) => p.id === data.plan);
  const start = Date.parse(data.period.start);
  const end = Date.parse(data.period.end);
  // Read once per mount: render must stay pure.
  const [now] = useState(Date.now);
  const elapsed = Math.min(1, Math.max(0, (now - start) / (end - start)));
  const daysLeft = Math.max(0, Math.ceil((end - now) / 86_400_000));
  const closest = [...data.limits].sort((a, b) => shareOf(b) - shareOf(a))[0];
  const healthy = ["active", "trialing"].includes(data.status);
  return (
    <section aria-label="Summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatTile
        label="Plan" icon={CreditCard}
        value={
          <span className="flex flex-wrap items-center gap-2">
            {plan?.name ?? data.plan}
            <Badge variant={healthy ? "secondary" : "destructive"} className="font-normal capitalize">
              {data.status.replace("_", " ")}
            </Badge>
          </span>
        }
        hint={
          data.wallet
            ? data.plan === "free"
              ? "No monthly fee"
              : `${rupees(PLANS[data.plan].monthlyInr)} a month · ${next ? `ends ${date(data.period.end)}, then ${PLANS[next].name}` : `renews ${date(data.period.end)}`}`
            : `${plan && plan.monthlyUsd > 0 ? `${usd(plan.monthlyUsd)} a month · ` : ""}${data.cancelAtPeriodEnd ? `ends ${date(data.period.end)}, then ${PLANS.free.name}` : `renews ${date(data.period.end)}`}`
        }
      />
      <StatTile
        label={data.wallet ? "Usage this period" : "Usage billed this period"} icon={data.wallet ? IndianRupee : DollarSign} value={money(data.usage.amountUsd)}
        hint={data.usage.daily.length > 0 ? `${money(data.usage.amountUsd / data.usage.daily.length)} a day on average` : "Nothing billed yet"}
      >
        <SpendSpark rows={data.usage.daily} />
      </StatTile>
      <StatTile label="Billing period" icon={CalendarClock} value={`${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`} hint={`${date(data.period.start)} to ${date(data.period.end)}`}>
        <Progress value={elapsed * 100} className="h-2" aria-label="Share of the billing period gone" />
      </StatTile>
      {closest && (
        <StatTile
          label="Closest limit" icon={Gauge}
          value={`${Math.round(shareOf(closest) * 100)}%`}
          hint={`${LIMIT_LABELS[closest.key]}: ${limitValue(closest, closest.used)} of ${limitValue(closest, closest.limit)}${data.enforced ? "" : " · not enforced"}`}
        >
          <Progress value={shareOf(closest) * 100} className={cn("h-2", toneClass(shareOf(closest)))} aria-label={`${LIMIT_LABELS[closest.key]} used`} />
        </StatTile>
      )}
    </section>
  );
}

/** One plan to compare and pick: price, what it allows, and the action that moves to it. */
function PlanCard({ p, data, isAdmin, busy, choose }: { p: BillingOverview["plans"][number]; data: BillingOverview; isAdmin: boolean; busy: string | null; choose: (plan: PlanId) => void }) {
  const { wallet } = data;
  const current = p.id === data.plan;
  // A change is waiting for the month to end: the current plan's button takes it back.
  const leaving = current && !!wallet?.nextPlan;
  const currentPrice = data.plans.find((x) => x.id === data.plan)?.monthlyUsd ?? 0;
  const action = leaving ? `Keep ${p.name}` : wallet?.nextPlan === p.id ? `Starts ${date(data.period.end)}` : p.id === "free" ? "Downgrade at period end" : p.monthlyUsd > currentPrice ? `Upgrade to ${p.name}` : `Switch to ${p.name}`;
  return (
    <Card className={cn("gap-4", current && "border-primary ring-1 ring-primary")}>
      <CardHeader className="gap-1">
        <CardTitle className="flex items-center justify-between gap-2">
          {p.name}
          {current && <Badge>Current</Badge>}
        </CardTitle>
        <p className="flex items-baseline gap-1">
          <span className="text-3xl font-bold tabular-nums">{wallet ? `₹${p.monthlyInr.toLocaleString("en-IN")}` : usd(p.monthlyUsd)}</span>
          <span className="text-sm text-muted-foreground">/ month</span>
        </p>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4 text-sm">
        <Separator />
        <ul className="flex flex-1 flex-col gap-2">
          {Object.entries(p.limits).filter(([key]) => !wallet || key !== "aiUsageUsd").map(([key, value]) => (
            <li key={key} className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
              <span>{key === "aiUsageUsd" ? `Usage up to ${usd(value)}` : `${number(value)} ${LIMIT_LABELS[key as keyof typeof LIMIT_LABELS].toLowerCase()}`}</span>
            </li>
          ))}
        </ul>
        {current && !leaving ? (
          <Button variant="outline" disabled>
            Current plan
          </Button>
        ) : (
          <Button
            variant={p.id === "free" ? "outline" : "default"}
            disabled={!isAdmin || busy !== null || (wallet ? wallet.nextPlan === p.id : !data.stripe || (p.id === "free" && !data.hasSubscription))}
            onClick={() => choose(p.id)}
          >
            {busy === p.id ? "Opening…" : action}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/** One limit as a card: used of allowed, what is left, and a bar that turns amber near the limit and red at it. */
function LimitCard({ l }: { l: LimitUsage }) {
  const share = shareOf(l);
  const left = Math.max(0, l.limit - l.used);
  return (
    <Card className="gap-3 py-5">
      <CardContent className="flex flex-col gap-3 px-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{LIMIT_LABELS[l.key]}</span>
          {share >= 1 ? (
            <Badge variant="destructive">At limit</Badge>
          ) : share >= 0.8 ? (
            <Badge variant="outline" className="text-warning">
              Nearly full
            </Badge>
          ) : null}
        </div>
        <p className="flex items-baseline gap-1">
          <span className="text-2xl font-bold tabular-nums">{limitValue(l, l.used)}</span>
          <span className="text-sm text-muted-foreground">of {limitValue(l, l.limit)}</span>
        </p>
        <Progress value={share * 100} className={cn("h-2", toneClass(share))} aria-label={`${LIMIT_LABELS[l.key]} used`} />
        <span className="text-xs text-muted-foreground">
          {Math.round(share * 100)}% used · {limitValue(l, left)} left
        </span>
      </CardContent>
    </Card>
  );
}

function BillingTabs({
  data,
  isAdmin,
  busy,
  choose,
  reload,
}: {
  data: BillingOverview;
  isAdmin: boolean;
  busy: string | null;
  choose: (plan: PlanId) => void;
  reload: () => void;
}) {
  const { wallet } = data;
  const [tab, setTab] = usePageTab("/billing");
  return (
    <div className="flex flex-col gap-6">
      {wallet && <WalletBalance wallet={wallet} isAdmin={isAdmin} onChanged={reload} />}
      <Summary data={data} />

      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <TabsList>
          <TabsTrigger value="plan">Plan</TabsTrigger>
          <TabsTrigger value="usage">Usage</TabsTrigger>
          {/* Receipts name the buyer and the payment, so members do not see them. */}
          {(!wallet || isAdmin) && <TabsTrigger value="invoices">{wallet ? "Receipts" : "Invoices"}</TabsTrigger>}
          {wallet && <TabsTrigger value="statement">Statement</TabsTrigger>}
          <TabsTrigger value="limits">Limits</TabsTrigger>
        </TabsList>

        <TabsContent value="plan" className="flex flex-col gap-4">
          {!data.stripe && !wallet && (
            <Alert>
              <Info aria-hidden />
              <AlertTitle>Payments are not set up on this server</AlertTitle>
              <AlertDescription>Plans cannot be bought here, and limits are not enforced.</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {data.plans.map((p) => (
              <PlanCard key={p.id} p={p} data={data} isAdmin={isAdmin} busy={busy} choose={choose} />
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {wallet
              ? "AI, speech, calls and messages are taken from the wallet as you use them, at the same price on every plan. With your own AI or phone account you pay the provider directly, and a small platform fee is taken per reply and call minute."
              : "Usage of the platform's AI, speech, call and email services is billed on the next invoice. With your own AI or phone account you pay the provider directly, plus a small platform fee per reply and call minute."}
            {wallet?.gst && " Plan fees and usage are before GST, which is added when you put money in the wallet."}
          </p>
        </TabsContent>

        <TabsContent value="usage" className="flex flex-col gap-4">
          <section aria-label="Usage by kind" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.usage.byKind.map((k) => (
              <StatTile key={k.kind} label={USAGE_KIND_LABELS[k.kind]} icon={KIND_ICONS[k.kind]} value={number(k.quantity)} hint={`${k.events} ledger ${k.events === 1 ? "entry" : "entries"}`} />
            ))}
          </section>
          <Ledger usage={data.usage} />
        </TabsContent>

        {wallet && (
          <TabsContent value="statement">
            {/* Read again after a payment or a plan change. */}
            <Statement key={wallet.balanceInr} />
          </TabsContent>
        )}

        <TabsContent value="invoices">
          {wallet ? (
            isAdmin && <Receipts key={wallet.balanceInr} />
          ) : data.invoices.length === 0 ? (
            <EmptyState icon={FileText} title="No invoices yet" description="Invoices appear here once Stripe issues the first one." />
          ) : (
            <Card>
              <CardContent className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="text-right">Paid</TableHead>
                      <TableHead className="w-10">
                        <span className="sr-only">Open</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.invoices.map((i) => (
                      <TableRow key={i.id}>
                        <TableCell className="font-medium">{i.number ?? i.id}</TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {date(i.periodStart)} to {date(i.periodEnd)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={i.status === "paid" ? "secondary" : i.status === "open" || i.status === "draft" ? "outline" : "destructive"} className="capitalize">
                            {i.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{amount(i.amountDue, i.currency)}</TableCell>
                        <TableCell className="text-right tabular-nums">{amount(i.amountPaid, i.currency)}</TableCell>
                        <TableCell>
                          {i.hostedInvoiceUrl && (
                            <Button variant="ghost" size="icon" asChild>
                              <a href={i.hostedInvoiceUrl} target="_blank" rel="noreferrer" aria-label={`Open invoice ${i.number ?? i.id}`}>
                                <ExternalLink />
                              </a>
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="limits" className="flex flex-col gap-4">
          {!data.enforced && (
            <Alert>
              <Info aria-hidden />
              <AlertTitle>Limits are not enforced</AlertTitle>
              <AlertDescription>Billing is off on this server, so these limits are shown but nothing is stopped at them.</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.limits.map((l) => (
              <LimitCard key={l.key} l={l} />
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function BillingPage() {
  // useSearchParams needs a Suspense boundary to prerender.
  return (
    <Suspense>
      <Billing />
    </Suspense>
  );
}

/** The period's ledger entries, newest first, a page at a time from the server; the tiles above count them, so pages line up. */
function Ledger({ usage }: { usage: UsageSummary }) {
  const money = use(Money);
  const [kind, setKind] = useState<UsageKind | "all">("all");
  const paged = useCursorPaged(kind);
  const range = `from=${encodeURIComponent(usage.from)}&to=${encodeURIComponent(usage.to)}${kind === "all" ? "" : `&kind=${kind}`}`;
  const page = useApiQuery<UsageEventPage>(`/billing/usage/events?${range}&${paged.query}`, { keepPrevious: true });
  const total = kind === "all" ? usage.byKind.reduce((n, k) => n + k.events, 0) : (usage.byKind.find((k) => k.kind === kind)?.events ?? 0);
  const pager = paged.pager({
    nextCursor: page.loading ? null : (page.data?.nextCursor ?? null),
    prevCursor: page.loading ? null : (page.data?.prevCursor ?? null),
    rows: page.loading ? 1 : (page.data?.data.length ?? 1),
    total,
  });
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle>Ledger entries</CardTitle>
        <Select value={kind} onValueChange={(v) => setKind(v as UsageKind | "all")}>
          <SelectTrigger className="w-44" aria-label="Kind">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All kinds</SelectItem>
            {USAGE_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {USAGE_KIND_LABELS[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {page.error ? (
          <ErrorState message={page.error.message} onRetry={page.reload} />
        ) : page.data && page.data.data.length === 0 ? (
          <EmptyState icon={Receipt} title="Nothing recorded yet" description="Usage appears here as conversations, calls and tools run this period." />
        ) : (
          <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>When</TableHead>
                        <TableHead>Kind</TableHead>
                        <TableHead className="text-right">Quantity</TableHead>
                        <TableHead className="text-right">Billed</TableHead>
                        <TableHead>Source</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(page.data?.data ?? []).map((e) => (
                        <TableRow key={e.id}>
                          <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(e.occurredAt).toLocaleString()}</TableCell>
                          <TableCell>{USAGE_KIND_LABELS[e.kind]}</TableCell>
                          <TableCell className="text-right tabular-nums">{number(e.quantity)}</TableCell>
                          <TableCell className="text-right tabular-nums">{e.amountUsd === null ? "—" : money(e.amountUsd)}</TableCell>
                          <TableCell>
                            <span className="flex items-center gap-2">
                              <Badge variant="outline" className="font-normal">
                                {e.sourceType}
                              </Badge>
                              <span className="max-w-48 truncate font-mono text-xs text-muted-foreground" title={e.sourceId}>
                                {e.sourceId}
                              </span>
                            </span>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
            <TablePager {...pager} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
