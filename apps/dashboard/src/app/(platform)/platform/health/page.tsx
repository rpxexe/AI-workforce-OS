"use client";

// Phase 19: platform health: stuck workflow runs, webhook backlog, failed documents and provider failures, with links to each organization.
import type { PlatformHealth } from "@workforce/shared";
import { Activity, CircleAlert, CircleCheck, Cpu, FileWarning, RefreshCw, Timer, TriangleAlert, Webhook, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { RelativeTime } from "@/components/customers/meta";
import { count, PROVIDER_FAILURE_ALERT } from "@/components/platform/meta";
import { ErrorState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApiQuery } from "@/lib/api";
import { cn } from "@/lib/utils";

const orgHref = (id: string) => `/platform/organizations/${encodeURIComponent(id)}`;
/** How often the page asks again while it is open. */
const REFRESH_MS = 60_000;

// Stands in for the real data so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: PlatformHealth = {
  overdueWorkflowRuns: [],
  webhookDeliveries: { pending: 0, failed: 0 },
  failedDocuments: [],
  providers: { attempts: 1200, failures: 12, failureRate: 0.01 },
  jobBackend: "inngest",
};

type Level = "ok" | "warning" | "problem";
const LEVEL: Record<Level, { label: string; icon: LucideIcon; text: string; tile: string; badge: string }> = {
  ok: { label: "Normal", icon: CircleCheck, text: "text-success", tile: "bg-success/10 text-success", badge: "border-success/40 text-success" },
  warning: { label: "Warning", icon: TriangleAlert, text: "text-warning", tile: "bg-warning/10 text-warning", badge: "border-warning/40 text-warning" },
  problem: { label: "Problem", icon: CircleAlert, text: "text-destructive", tile: "bg-destructive/10 text-destructive", badge: "border-destructive/40 text-destructive" },
};
const RANK: Record<Level, number> = { ok: 0, warning: 1, problem: 2 };

type Check = { key: string; title: string; icon: LucideIcon; level: Level; value: string; hint: string; extra?: React.ReactNode };

/** Each area's state, from the same numbers the lists below show. */
function checksOf(h: PlatformHealth): Check[] {
  const rate = h.providers.failureRate;
  const providerLevel: Level = h.providers.attempts === 0 || h.providers.failures === 0 ? "ok" : rate >= PROVIDER_FAILURE_ALERT ? "problem" : "warning";
  return [
    {
      key: "providers",
      title: "AI providers",
      icon: Cpu,
      level: providerLevel,
      value: `${(rate * 100).toFixed(1)}%`,
      hint: `${count(h.providers.failures)} of ${count(h.providers.attempts)} attempts failed, last 24 hours`,
      // The bar fills at the alert threshold, so "full" means "act now".
      extra: (
        <Progress
          value={Math.min(100, (rate / PROVIDER_FAILURE_ALERT) * 100)}
          aria-label={`Failure rate against the ${PROVIDER_FAILURE_ALERT * 100}% alert level`}
          className={cn("h-1.5", providerLevel === "problem" ? "*:data-[slot=progress-indicator]:bg-destructive" : providerLevel === "warning" ? "*:data-[slot=progress-indicator]:bg-warning" : "*:data-[slot=progress-indicator]:bg-success")}
        />
      ),
    },
    {
      key: "runs",
      title: "Workflow runs",
      icon: Timer,
      level: h.overdueWorkflowRuns.length > 0 ? "problem" : "ok",
      value: h.overdueWorkflowRuns.length > 0 ? `${count(h.overdueWorkflowRuns.length)} overdue` : "On time",
      hint: "Queued a minute late, or running with an expired lock",
    },
    {
      key: "webhooks",
      title: "Webhook deliveries",
      icon: Webhook,
      level: h.webhookDeliveries.failed > 0 ? "warning" : "ok",
      value: h.webhookDeliveries.failed > 0 ? `${count(h.webhookDeliveries.failed)} failed` : "Delivering",
      hint: `${count(h.webhookDeliveries.pending)} pending, last 7 days`,
    },
    {
      key: "documents",
      title: "Knowledge documents",
      icon: FileWarning,
      level: h.failedDocuments.length > 0 ? "warning" : "ok",
      value: h.failedDocuments.length > 0 ? `${count(h.failedDocuments.length)} failed` : "Processing",
      hint: "Uploads that failed processing, last 7 days",
    },
  ];
}

export default function PlatformHealthPage() {
  const { data, error, loading, reload } = useApiQuery<PlatformHealth>("/platform/health", { keepPrevious: true });
  // Asks again every minute while open, so the page can sit on a second screen.
  useEffect(() => {
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Health" description="Problems across every organization right now. Refreshes every minute; lists show up to 50 entries.">
        <Button variant="outline" size="sm" onClick={reload} disabled={loading}>
          {loading ? <Spinner /> : <RefreshCw aria-hidden />} Refresh
        </Button>
      </PageHeader>
      {error && !data ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="platform-health" label="Loading health">
          {(data) => <Health data={data} />}
        </Skullet>
      )}
    </div>
  );
}

function Health({ data }: { data: PlatformHealth }) {
  const checks = checksOf(data);
  const worst = checks.reduce<Level>((w, c) => (RANK[c.level] > RANK[w] ? c.level : w), "ok");
  const failing = checks.filter((c) => c.level !== "ok");
  const overall = LEVEL[worst];

  return (
    <div className="flex flex-col gap-6">
      {/* One line that answers "is anything wrong?" before the details. */}
      <Card className={cn("flex-row items-center gap-4 px-6 py-5", worst !== "ok" && (worst === "problem" ? "border-destructive/40" : "border-warning/40"))}>
        <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-full", overall.tile)}>
          <overall.icon className="size-5" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-semibold">{worst === "ok" ? "All systems normal" : `${failing.length} ${failing.length === 1 ? "area needs" : "areas need"} attention`}</span>
          <span className="truncate text-sm text-muted-foreground">{worst === "ok" ? "Providers, workflow runs, webhooks and documents are all within range." : failing.map((c) => c.title).join(" · ")}</span>
        </div>
        <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">
          <Activity aria-hidden /> Jobs on {data.jobBackend}
        </Badge>
      </Card>

      <section aria-label="Checks" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {checks.map((c) => {
          const l = LEVEL[c.level];
          return (
            <Card key={c.key} className="gap-3 py-5">
              <CardContent className="flex items-center justify-between gap-2 px-5">
                <span className="flex items-center gap-2 text-sm font-medium">
                  <c.icon className="size-4 text-muted-foreground" aria-hidden />
                  {c.title}
                </span>
                <Badge variant="outline" className={l.badge}>
                  <l.icon aria-hidden /> {l.label}
                </Badge>
              </CardContent>
              <CardContent className="flex flex-col gap-1 px-5">
                <span className={cn("text-2xl font-bold tabular-nums", c.level !== "ok" && l.text)}>{c.value}</span>
                <span className="text-xs text-muted-foreground">{c.hint}</span>
              </CardContent>
              {c.extra && <CardContent className="px-5">{c.extra}</CardContent>}
            </Card>
          );
        })}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="gap-0">
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2">
              <Timer className="size-4 text-muted-foreground" aria-hidden /> Overdue workflow runs
            </CardTitle>
            <CardDescription>Stuck or backlogged runs, oldest first.</CardDescription>
          </CardHeader>
          {data.overdueWorkflowRuns.length === 0 ? (
            <CardContent>
              <Nothing title="No overdue runs" text="Every queued run started on time." />
            </CardContent>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Run</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-6 text-right">Due</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.overdueWorkflowRuns.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="max-w-56 pl-6">
                      <Link href={orgHref(r.organizationId)} className="flex min-w-0 flex-col hover:underline">
                        <span className="truncate font-mono text-xs">{r.id}</span>
                        <span className="truncate text-xs text-muted-foreground">{r.organizationId}</span>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={r.status === "RUNNING" ? LEVEL.problem.badge : LEVEL.warning.badge}>
                        {r.status.toLowerCase()}
                      </Badge>
                    </TableCell>
                    <TableCell className="pr-6 text-right text-muted-foreground">{r.runAt ? <RelativeTime iso={r.runAt} /> : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>

        <Card className="gap-0">
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2">
              <FileWarning className="size-4 text-muted-foreground" aria-hidden /> Failed documents
            </CardTitle>
            <CardDescription>Knowledge uploads that failed processing in the last 7 days.</CardDescription>
          </CardHeader>
          {data.failedDocuments.length === 0 ? (
            <CardContent>
              <Nothing title="No failed documents" text="Every upload this week was processed." />
            </CardContent>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Document</TableHead>
                  <TableHead className="pr-6 text-right">Uploaded</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.failedDocuments.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="max-w-64 pl-6">
                      <Link href={orgHref(d.organizationId)} className="flex min-w-0 flex-col hover:underline">
                        <span className="truncate font-mono text-xs">{d.id}</span>
                        <span className="truncate text-xs text-muted-foreground">{d.organizationId}</span>
                      </Link>
                    </TableCell>
                    <TableCell className="pr-6 text-right text-muted-foreground">
                      <RelativeTime iso={d.createdAt} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}

function Nothing({ title, text }: { title: string; text: string }) {
  return (
    <Empty className="border border-dashed p-6">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="bg-success/10 text-success">
          <CircleCheck aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
