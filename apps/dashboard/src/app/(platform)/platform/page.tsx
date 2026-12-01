"use client";

// The platform's home, laid out like the organization dashboard: four numbers, what needs a platform admin now,
// plans, the organizations billed most and the latest admin activity. Every number links to its page.
import { PLANS, type PlanId, type PlatformAdminInfo, type PlatformAuditPage, type PlatformHealth, type PlatformMe, type PlatformOrganizationSummary, type PlatformUsage, type ReviewQueue } from "@workforce/shared";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Building2,
  CircleCheck,
  FileWarning,
  History,
  ClipboardCheck,
  KeyRound,
  Lock,
  MessagesSquare,
  ShieldAlert,
  Timer,
  Webhook,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { AUDIT_SAMPLE, AuditTable } from "@/components/platform/audit-table";
import { PROVIDER_FAILURE_ALERT } from "@/components/platform/meta";
import { EmptyState, ErrorState, PageHeader, StatTile } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { useApiQuery } from "@/lib/api";

const PLAN_IDS = Object.keys(PLANS) as PlanId[];
const n = (v: number) => v.toLocaleString("en-US");
const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** A link to the page with the full story, for a card's header. */
function More({ href, children }: { href: string; children: string }) {
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link href={href}>
        {children}
        <ArrowRight aria-hidden />
      </Link>
    </Button>
  );
}

/** A stat tile that opens the page behind its number. */
function TileLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="rounded-xl outline-none transition-opacity hover:opacity-80 focus-visible:ring-[3px] focus-visible:ring-ring/50">
      {children}
    </Link>
  );
}

export default function PlatformDashboardPage() {
  // The last 30 days; the API's `to` is exclusive, so it is tomorrow. Read once per mount: render must stay pure.
  const [now] = useState(Date.now);
  const from = isoDay(new Date(now - 29 * 86_400_000));
  const to = isoDay(new Date(now + 86_400_000));
  const summary = useApiQuery<PlatformOrganizationSummary>("/platform/organizations/summary");
  const health = useApiQuery<PlatformHealth>("/platform/health");
  const usage = useApiQuery<PlatformUsage>(`/platform/usage?from=${from}&to=${to}`);
  const admins = useApiQuery<PlatformAdminInfo[]>("/platform/admins");
  const audit = useApiQuery<PlatformAuditPage>("/platform/audit?limit=6");
  // Only marketplace reviewers can read the queue; others never ask for it.
  const me = useApiQuery<PlatformMe>("/platform/auth/me");
  const review = useApiQuery<ReviewQueue>(me.data?.admin.marketplaceReviewer ? "/platform/marketplace/review" : null);

  const failed = [summary, health, usage].find((q) => q.error);
  const s = summary.data;
  const h = health.data;
  const u = usage.data;
  // Stands in for the real numbers so Skullet can draw a skeleton the shape of this page; never shown as data.
  const SAMPLE = {
    s: { total: 40, active: 38, suspended: 2, newLast30Days: 5, byPlan: Object.fromEntries(PLAN_IDS.map((p) => [p, 10])) as PlatformOrganizationSummary["byPlan"] },
    h: { overdueWorkflowRuns: [], webhookDeliveries: { pending: 0, failed: 0 }, failedDocuments: [], providers: { attempts: 1000, failures: 10, failureRate: 0.01 }, jobBackend: "inngest" } satisfies PlatformHealth,
    u: {
      from,
      to,
      totals: { costUsd: 40, billedUsd: 50, conversations: 1000, messages: 4000, voiceMinutes: 200, toolCalls: 300 },
      organizations: [],
      top: Array.from({ length: 5 }, (_, i) => ({ organizationId: `org_sample${i}`, name: "Sample organization", costUsd: 4, billedUsd: 5, conversations: 100, messages: 400, voiceMinutes: 20, toolCalls: 30 })),
      daily: [],
    } satisfies PlatformUsage,
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Dashboard" description="The platform at a glance. Usage covers the last 30 days. Customer content is never shown here." />
      {failed?.error ? (
        <ErrorState message={failed.error.message} onRetry={failed.reload} />
      ) : (
        <Skullet data={s && h && u ? { s, h, u } : undefined} sample={SAMPLE} id="platform-dashboard" label="Loading the dashboard">
          {({ s, h, u }) => (
        <div className="flex flex-col gap-6">
          <section aria-label="Platform" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <TileLink href="/platform/organizations">
              <StatTile label="Organizations" icon={Building2} value={n(s.total)} hint={`${n(s.newLast30Days)} new in 30 days · ${n(s.suspended)} suspended`} />
            </TileLink>
            <TileLink href="/platform/usage">
              <StatTile label="Billed, 30 days" icon={BarChart3} value={usd(u.totals.billedUsd)} hint={`${usd(u.totals.costUsd)} provider cost`} />
            </TileLink>
            <TileLink href="/platform/usage">
              <StatTile label="Conversations, 30 days" icon={MessagesSquare} value={n(u.totals.conversations)} hint={`${n(u.totals.messages)} AI messages · ${n(Math.round(u.totals.voiceMinutes))} voice min`} />
            </TileLink>
            <TileLink href="/platform/health">
              <StatTile
                label="Provider failure rate"
                icon={Activity}
                value={`${(h.providers.failureRate * 100).toFixed(1)}%`}
                hint={`${n(h.providers.failures)} of ${n(h.providers.attempts)} attempts, last 24 hours`}
              />
            </TileLink>
          </section>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <Attention summary={s} health={h} admins={admins.data ?? []} review={review.data} now={now} />
            </div>
            <Plans summary={s} />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <TopOrganizations usage={u} />
            <Card className="h-full gap-0 lg:col-span-2">
              <CardHeader className="pb-4">
                <CardTitle>Recent admin activity</CardTitle>
                <CardDescription>What platform admins did last.</CardDescription>
                <CardAction>
                  <More href="/platform/audit">Audit log</More>
                </CardAction>
              </CardHeader>
              {audit.error ? (
                <CardContent>
                  <ErrorState message={audit.error.message} onRetry={audit.reload} />
                </CardContent>
              ) : (
                <Skullet data={audit.data} sample={{ ...AUDIT_SAMPLE, data: AUDIT_SAMPLE.data.slice(0, 6) }} id="platform-dashboard-audit" label="Loading recent activity">
                  {(page) =>
                    page.data.length === 0 ? (
                      <CardContent>
                        <EmptyState icon={History} title="Nothing recorded yet" description="Suspensions, custom limits, deletions and admin changes appear here." />
                      </CardContent>
                    ) : (
                      <AuditTable rows={page.data} showOrganization />
                    )
                  }
                </Skullet>
              )}
            </Card>
          </div>
        </div>
          )}
        </Skullet>
      )}
    </div>
  );
}

type Tone = "danger" | "warning" | "info";
type Task = { key: string; tone: Tone; icon: LucideIcon; title: string; description: string; href: string; action: string };
const TONE: Record<Tone, string> = { danger: "text-destructive", warning: "text-warning", info: "text-info" };
const RANK: Record<Tone, number> = { danger: 0, warning: 1, info: 2 };

/** What a platform admin should look at now, most urgent first. */
function Attention({ summary: s, health: h, admins, review, now }: { summary: PlatformOrganizationSummary; health: PlatformHealth; admins: PlatformAdminInfo[]; review: ReviewQueue | undefined; now: number }) {
  const tasks: Task[] = [];
  const plural = (count: number, one: string, many: string) => `${n(count)} ${count === 1 ? one : many}`;
  if (h.providers.attempts > 0 && h.providers.failureRate >= PROVIDER_FAILURE_ALERT)
    tasks.push({ key: "providers", tone: "danger", icon: Activity, title: `Providers are failing ${(h.providers.failureRate * 100).toFixed(1)}% of attempts`, description: `${plural(h.providers.failures, "failure", "failures")} in the last 24 hours.`, href: "/platform/health", action: "Health" });
  if (h.overdueWorkflowRuns.length > 0)
    tasks.push({ key: "runs", tone: "danger", icon: Timer, title: `${plural(h.overdueWorkflowRuns.length, "workflow run is", "workflow runs are")} overdue`, description: "Stuck or backlogged; check the job backend.", href: "/platform/health", action: "Health" });
  if (h.webhookDeliveries.failed > 0)
    tasks.push({ key: "webhooks", tone: "warning", icon: Webhook, title: `${plural(h.webhookDeliveries.failed, "webhook delivery", "webhook deliveries")} failed`, description: `${n(h.webhookDeliveries.pending)} pending, last 7 days.`, href: "/platform/health", action: "Health" });
  if (h.failedDocuments.length > 0)
    tasks.push({ key: "documents", tone: "warning", icon: FileWarning, title: `${plural(h.failedDocuments.length, "document", "documents")} failed processing`, description: "Knowledge uploads in the last 7 days.", href: "/platform/health", action: "Health" });
  if (s.suspended > 0)
    tasks.push({ key: "suspended", tone: "info", icon: ShieldAlert, title: `${plural(s.suspended, "organization is", "organizations are")} suspended`, description: "Reads work; writes and AI replies are refused.", href: "/platform/organizations", action: "Organizations" });
  // A lock that expires while the page is open shows until the next load.
  const locked = admins.filter((a) => a.status === "ACTIVE" && a.lockedUntil && Date.parse(a.lockedUntil) > now);
  if (locked.length > 0)
    tasks.push({ key: "locked", tone: "warning", icon: Lock, title: `${plural(locked.length, "admin is", "admins are")} locked out`, description: locked.map((a) => a.email).slice(0, 3).join(", "), href: "/platform/admins", action: "Admins" });
  const pending = admins.filter((a) => a.status === "ACTIVE" && !a.enrolled);
  if (pending.length > 0)
    tasks.push({ key: "enroll", tone: "info", icon: KeyRound, title: `${plural(pending.length, "admin has", "admins have")} not finished setup`, description: pending.map((a) => a.email).slice(0, 3).join(", "), href: "/platform/admins", action: "Admins" });
  if (review && review.reports.length > 0)
    tasks.push({ key: "reports", tone: "warning", icon: ShieldAlert, title: `${plural(review.reports.length, "marketplace report is", "marketplace reports are")} open`, description: "Abuse or security reports on listings.", href: "/platform/marketplace", action: "Review" });
  if (review && review.pending.length > 0)
    tasks.push({ key: "pending", tone: "info", icon: ClipboardCheck, title: `${plural(review.pending.length, "marketplace version is", "marketplace versions are")} waiting for review`, description: "Nobody can install them until they are approved.", href: "/platform/marketplace", action: "Review" });
  tasks.sort((a, b) => RANK[a.tone] - RANK[b.tone]);

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Needs attention</CardTitle>
        <CardDescription>Most urgent first.</CardDescription>
      </CardHeader>
      <CardContent>
        {tasks.length === 0 ? (
          <EmptyState icon={CircleCheck} title="All clear" description="Providers, jobs, webhooks and admins are all within range." />
        ) : (
          <ItemGroup className="gap-2">
            {tasks.map((t) => (
              <Item key={t.key} variant="outline" size="sm">
                <ItemMedia variant="icon">
                  <t.icon className={TONE[t.tone]} aria-hidden />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{t.title}</ItemTitle>
                  <ItemDescription>{t.description}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button variant="outline" size="sm" asChild>
                    <Link href={t.href}>{t.action}</Link>
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </CardContent>
    </Card>
  );
}

/** Organizations per plan, as a share of all of them. */
function Plans({ summary: s }: { summary: PlatformOrganizationSummary }) {
  const paying = PLAN_IDS.filter((p) => p !== "free").reduce((sum, p) => sum + s.byPlan[p], 0);
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Plans</CardTitle>
        <CardDescription>
          {n(paying)} paying of {n(s.total)}
        </CardDescription>
        <CardAction>
          <More href="/platform/organizations">Organizations</More>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {PLAN_IDS.map((p) => {
          const share = s.total > 0 ? s.byPlan[p] / s.total : 0;
          return (
            <div key={p} className="flex flex-col gap-1.5">
              <div className="flex justify-between gap-2 text-sm">
                <span>{PLANS[p].name}</span>
                <span className="tabular-nums text-muted-foreground">
                  {n(s.byPlan[p])} · {Math.round(share * 100)}%
                </span>
              </div>
              <Progress value={share * 100} className="h-2" aria-label={`${PLANS[p].name} share`} />
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

/** The organizations billed most in the last 30 days. */
function TopOrganizations({ usage }: { usage: PlatformUsage }) {
  const top = usage.top.slice(0, 5);
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Top organizations</CardTitle>
        <CardDescription>Billed most in 30 days.</CardDescription>
        <CardAction>
          <More href="/platform/usage">Usage</More>
        </CardAction>
      </CardHeader>
      <CardContent>
        {top.length === 0 ? (
          <EmptyState icon={BarChart3} title="No usage yet" description="Nothing was billed in the last 30 days." />
        ) : (
          <ul className="flex flex-col divide-y">
            {top.map((o) => (
              <li key={o.organizationId}>
                <Link href={`/platform/organizations/${encodeURIComponent(o.organizationId)}`} className="flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-muted/50">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{o.name ?? o.organizationId}</span>
                    <span className="truncate text-xs text-muted-foreground">{n(o.conversations)} conversations</span>
                  </span>
                  <span className="text-sm font-semibold tabular-nums">{usd(o.billedUsd)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
