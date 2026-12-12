"use client";

// Phase D: the Calls tab of Analytics. Connect rate, the lead funnel, the best time to call, who and which line does
// best, and how fast employees answer week by week.
import { LEAD_STATUS_LABELS, type CallAnalytics } from "@workforce/shared";
import { Clock, PhoneOutgoing, Sparkles, Timer, Wallet } from "lucide-react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { formatSeconds } from "@/components/calls/call-format";
import { EmptyState, StatTile } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CallAlerts } from "./call-alerts";
import { bestTimes, connectRate, funnelOf } from "./call-stats";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pct = (rate: number | null) => (rate === null ? "—" : `${Math.round(rate * 100)}%`);
const ms = (v: number | null) => (v === null ? "—" : formatSeconds(v));
const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;
const latencyConfig = { p50Ms: { label: "Typical", color: "var(--chart-1)" }, p95Ms: { label: "Slowest 5%", color: "var(--chart-2)" } } satisfies ChartConfig;

/** Change against the period before, in percentage points. */
function RateChange({ now, before }: { now: number | null; before: number | null }) {
  if (now === null || before === null) return null;
  const points = Math.round((now - before) * 100);
  if (points === 0) return null;
  return <Badge variant={points > 0 ? "secondary" : "outline"}>{`${points > 0 ? "+" : ""}${points} pts`}</Badge>;
}

export function CallsTab({ data, workspaceId }: { data: CallAnalytics; workspaceId: string }) {
  return (
    <div className="flex flex-col gap-4">
      {data.now.calls === 0 ? (
        <EmptyState icon={PhoneOutgoing} title="No calls in this period" description="Call results appear here once employees take or make calls." />
      ) : (
        <CallResults data={data} />
      )}
      <CallAlerts workspaceId={workspaceId} />
    </div>
  );
}

function CallResults({ data }: { data: CallAnalytics }) {
  const rate = connectRate(data.now);
  const best = bestTimes(data.heatmap);
  const funnel = funnelOf(data.now);
  const perLead = data.lineSpendUsd !== null && data.now.interested > 0 ? data.lineSpendUsd / data.now.interested : null;
  const top = Math.max(1, ...data.leadStatuses.map((s) => s.count));
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile icon={PhoneOutgoing} label="Connect rate" value={pct(rate)} hint={`${data.now.outboundConnected} of ${data.now.outbound} outbound calls reached a person`} badge={<RateChange now={rate} before={connectRate(data.before)} />} />
        <StatTile icon={Sparkles} label="Interested leads" value={data.now.interested} hint={`${data.now.callback} asked for a callback`} />
        <StatTile icon={Timer} label="Average talk time" value={data.now.avgTalkSec === null ? "—" : formatSeconds(data.now.avgTalkSec * 1000)} hint="Calls a person answered" />
        <StatTile
          icon={Wallet}
          label="Line cost per interested lead"
          value={perLead === null ? "—" : `$${perLead.toFixed(2)}`}
          hint={data.lineSpendUsd === null ? "Shown once calls are priced (10 minutes after they end)" : `$${data.lineSpendUsd.toFixed(2)} on phone lines; AI and speech are not included`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Lead funnel</CardTitle>
            <CardDescription>Every call in the period, from placed to interested.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {funnel.map((step) => (
              <div key={step.label} className="flex flex-col gap-1">
                <div className="flex justify-between text-sm">
                  <span>{step.label}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {step.count} · {pct(step.share)}
                  </span>
                </div>
                <Progress value={(step.share ?? 0) * 100} aria-label={`${step.label}: ${pct(step.share)}`} />
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Lead status</CardTitle>
            <CardDescription>What the after-call analysis found, every call.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {data.leadStatuses.length === 0 && <p className="text-sm text-muted-foreground">No call has been analyzed yet.</p>}
            {data.leadStatuses.map((s) => (
              <div key={s.status} className="flex flex-col gap-1">
                <div className="flex justify-between text-sm">
                  <span>{LEAD_STATUS_LABELS[s.status]}</span>
                  <span className="text-muted-foreground tabular-nums">{s.count}</span>
                </div>
                <Progress value={(s.count / top) * 100} aria-label={`${LEAD_STATUS_LABELS[s.status]}: ${s.count}`} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Best time to call</CardTitle>
          <CardDescription>
            Share of outbound calls a person answered, by when they were placed (your time zone). Darker is better.
            {best.length > 0 && ` Best: ${best.map((b) => `${WEEKDAYS[b.weekday - 1]} ${hourLabel(b.hour)} (${pct(b.rate)})`).join(", ")}.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {/* The best slots are in the description above; the grid is a picture of the same numbers. */}
          <div className="grid min-w-[640px] grid-cols-[2.5rem_repeat(24,1fr)] gap-0.5 text-[10px] text-muted-foreground" aria-hidden>
            <span />
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="text-center">
                {h % 3 === 0 ? h : ""}
              </span>
            ))}
            {WEEKDAYS.map((day, d) => (
              <div key={day} className="contents">
                <span className="self-center">{day}</span>
                {Array.from({ length: 24 }, (_, h) => {
                  const cell = data.heatmap.find((c) => c.weekday === d + 1 && c.hour === h);
                  const share = cell && cell.calls > 0 ? cell.connected / cell.calls : null;
                  return (
                    <div
                      key={h}
                      title={cell ? `${day} ${hourLabel(h)}: ${cell.connected} of ${cell.calls} answered` : `${day} ${hourLabel(h)}: no calls`}
                      className={share === null ? "h-5 rounded-sm bg-muted" : "h-5 rounded-sm bg-primary"}
                      style={share === null ? undefined : { opacity: 0.15 + share * 0.85 }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="size-4" aria-hidden /> Time to answer
          </CardTitle>
          <CardDescription>From the caller&apos;s last word to the employee&apos;s first sound, every reply, by week.</CardDescription>
        </CardHeader>
        <CardContent>
          {data.latencyWeekly.length === 0 ? (
            <p className="text-sm text-muted-foreground">No replies were timed in this period.</p>
          ) : (
            <ChartContainer config={latencyConfig} className="aspect-auto h-56 w-full">
              <LineChart data={data.latencyWeekly} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="week" tickLine={false} axisLine={false} tickFormatter={(w: string) => new Date(`${w}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })} />
                <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => formatSeconds(v)} />
                <ChartTooltip content={<ChartTooltipContent formatter={(v, name) => `${latencyConfig[name as keyof typeof latencyConfig].label}: ${formatSeconds(Number(v))}`} />} />
                <Line dataKey="p50Ms" stroke="var(--color-p50Ms)" strokeWidth={2} dot={false} />
                <Line dataKey="p95Ms" stroke="var(--color-p95Ms)" strokeWidth={2} dot={false} />
              </LineChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="gap-0 pb-0">
          <CardHeader className="pb-4">
            <CardTitle>By employee</CardTitle>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Answered</TableHead>
                <TableHead className="text-right">Interested</TableHead>
                <TableHead className="text-right">Typical / slowest 5%</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.byEmployee.map((e) => (
                <TableRow key={e.employeeId}>
                  <TableCell className="font-medium">{e.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.calls}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(e.calls > 0 ? e.connected / e.calls : null)}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.interested}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {ms(e.p50Ms)} / {ms(e.p95Ms)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
        <Card className="gap-0 pb-0">
          <CardHeader className="pb-4">
            <CardTitle>By phone provider</CardTitle>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Provider</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Typical / slowest 5%</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.byProvider.map((p) => (
                <TableRow key={p.provider}>
                  <TableCell className="font-medium capitalize">{p.provider === "web" ? "Browser" : p.provider}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.calls}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {ms(p.p50Ms)} / {ms(p.p95Ms)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </div>
    </div>
  );
}
