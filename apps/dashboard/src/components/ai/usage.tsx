"use client";

import { AI_TASK_LABELS, type AiTask, type AiUsageCallPage, type AiUsageSummary } from "@workforce/shared";
import { Activity, CircleX, DollarSign, Shuffle, Timer } from "lucide-react";
import { useState } from "react";
import { timeAgo } from "@/components/inbox/meta";
import { Skeleton as Skullet } from "skullet/react";
import { EmptyState, ErrorState, StatTile } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useApiQuery } from "@/lib/api";
import { TablePager, useCursorPaged } from "@/components/table-pager";

const money = (v: number | null) => (v === null ? "—" : v < 0.01 && v > 0 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`);
const count = (n: number) => n.toLocaleString();
const taskLabel = (t: string) => AI_TASK_LABELS[t as AiTask]?.split(" (")[0] ?? t;

// Stands in for the real data so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: AiUsageSummary = {
  days: 30,
  totals: { calls: 1200, failures: 12, fallbacks: 8, inputTokens: 900_000, outputTokens: 300_000, costUsd: 12.34, avgLatencyMs: 1450 },
  byModel: ["gpt-4o-mini", "claude-sonnet-4", "gemini-2.5-flash"].map((model) => ({
    provider: "openai",
    model,
    calls: 400,
    failures: 4,
    inputTokens: 300_000,
    outputTokens: 100_000,
    costUsd: 4.11,
    avgLatencyMs: 1450,
    p50LatencyMs: 1300,
    p95LatencyMs: 2900,
  })),
  byTask: ["chat", "voice", "memory"].map((task) => ({ task, calls: 400, costUsd: 4.11 })),
};

export function Usage() {
  const [days, setDays] = useState("30");
  const { data, error, reload } = useApiQuery<AiUsageSummary>(`/ai/usage?days=${days}`);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Usage</CardTitle>
          <CardDescription>Every model call: who answered, tokens, cost (reported by the provider, else estimated from known prices) and time.</CardDescription>
        </div>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-36" aria-label="Period">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="1">Last 24 hours</SelectItem>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {error && !data ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : (
          <Skullet data={data} sample={SAMPLE} id="ai-usage" label="Loading usage">
            {(data) => <UsageReport data={data} days={days} />}
          </Skullet>
        )}
      </CardContent>
    </Card>
  );
}

function UsageReport({ data, days }: { data: AiUsageSummary; days: string }) {
  return data.totals.calls === 0 ? (
    <EmptyState icon={Activity} title="No model calls yet" description="Calls appear here as employees answer, graders run and memory is learned." />
  ) : (
    // Skullet wraps its content in a block, so this keeps the gaps the card content used to give.
    <div className="flex flex-col gap-6">
      {/* The card drops its side padding around tables so they run edge to edge; everything else gets it back. */}
      <div className="grid grid-cols-2 gap-3 px-4 md:grid-cols-5">
        <StatTile label="Calls" icon={Activity} value={count(data.totals.calls)} />
        <StatTile label="Failed" icon={CircleX} value={count(data.totals.failures)} />
        <StatTile label="Fallbacks" icon={Shuffle} value={count(data.totals.fallbacks)} />
        <StatTile label="Cost" icon={DollarSign} value={money(data.totals.costUsd)} />
        <StatTile label="Avg. time" icon={Timer} value={`${count(data.totals.avgLatencyMs)} ms`} />
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Model</TableHead>
              <TableHead className="text-right">Calls</TableHead>
              <TableHead className="text-right">Failed</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Tokens in / out</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead className="hidden text-right md:table-cell">Avg. time</TableHead>
              <TableHead className="hidden text-right md:table-cell">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="cursor-help underline decoration-dotted underline-offset-4">Typical / slowest</span>
                  </TooltipTrigger>
                  <TooltipContent>Successful calls: the median time to answer, and the time 95% of them beat (P50 / P95). Pick fast models for phone calls.</TooltipContent>
                </Tooltip>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.byModel.map((g) => (
              <TableRow key={`${g.provider}:${g.model}`}>
                <TableCell>
                  <span className="block font-medium">{g.model}</span>
                  <span className="text-xs text-muted-foreground">{g.provider}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{count(g.calls)}</TableCell>
                <TableCell className="text-right tabular-nums">{count(g.failures)}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">
                  {count(g.inputTokens)} / {count(g.outputTokens)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{money(g.costUsd)}</TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">{count(g.avgLatencyMs)} ms</TableCell>
                <TableCell className="hidden text-right tabular-nums md:table-cell">
                  {g.p50LatencyMs === null || g.p95LatencyMs === null ? "–" : `${count(g.p50LatencyMs)} / ${count(g.p95LatencyMs)} ms`}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-wrap gap-2 px-4">
        {data.byTask.map((t) => (
          <Badge key={t.task} variant="outline">
            {taskLabel(t.task)}: {count(t.calls)} calls, {money(t.costUsd)}
          </Badge>
        ))}
      </div>

      <Calls days={days} totals={data.totals} />
    </div>
  );
}

type Outcome = "all" | "failed";

/** The period's calls, newest first, a page at a time from the server; the totals above count them, so pages line up. */
function Calls({ days, totals }: { days: string; totals: AiUsageSummary["totals"] }) {
  const [outcome, setOutcome] = useState<Outcome>("all");
  const paged = useCursorPaged(`${days}:${outcome}`);
  const calls = useApiQuery<AiUsageCallPage>(`/ai/usage/calls?days=${days}&outcome=${outcome}&${paged.query}`, { keepPrevious: true });
  const pager = paged.pager({
    nextCursor: calls.loading ? null : (calls.data?.nextCursor ?? null),
    prevCursor: calls.loading ? null : (calls.data?.prevCursor ?? null),
    rows: calls.loading ? 1 : (calls.data?.data.length ?? 1),
    total: outcome === "failed" ? totals.failures : totals.calls,
  });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4">
        <h3 className="text-sm font-medium">Calls</h3>
        <ToggleGroup type="single" variant="outline" size="sm" value={outcome} onValueChange={(v) => v && setOutcome(v as Outcome)} aria-label="Filter calls">
          <ToggleGroupItem value="all" className="px-3">
            All
          </ToggleGroupItem>
          <ToggleGroupItem value="failed" className="px-3">
            Failed <span className="text-muted-foreground tabular-nums">{count(totals.failures)}</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {calls.error ? (
        <ErrorState message={calls.error.message} onRetry={calls.reload} />
      ) : calls.data && calls.data.data.length === 0 ? (
        <EmptyState icon={CircleX} title="No failed calls" description="Every model call in this period was answered." />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Task</TableHead>
                <TableHead>Model</TableHead>
                <TableHead>Result</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Tokens</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="hidden text-right md:table-cell">Time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(calls.data?.data ?? []).map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{timeAgo(r.createdAt)}</TableCell>
                  <TableCell>{taskLabel(r.task)}</TableCell>
                  <TableCell>
                    <span className="block">{r.model}</span>
                    <span className="text-xs text-muted-foreground">
                      {r.provider}
                      {r.credentialId ? " · your key" : ""}
                      {r.attempt > 1 ? ` · fallback ${r.attempt - 1}` : ""}
                    </span>
                  </TableCell>
                  <TableCell>
                    {r.success ? (
                      <Badge variant="secondary">Answered</Badge>
                    ) : (
                      <span className="flex flex-col gap-1">
                        <Badge variant="destructive">{r.errorKind ?? "Failed"}</Badge>
                        {r.error && <span className="max-w-xs truncate text-xs text-muted-foreground" title={r.error}>{r.error}</span>}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    {count(r.inputTokens)} / {count(r.outputTokens)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.costUsd)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{count(r.latencyMs)} ms</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pager} />
        </div>
      )}
    </div>
  );
}
