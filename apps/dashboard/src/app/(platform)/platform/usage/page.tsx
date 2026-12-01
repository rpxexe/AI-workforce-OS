"use client";

// Phase 19: usage across every organization for a date range, from the usage ledger (Phase 16).
import type { PlatformUsage, PlatformUsageRow } from "@workforce/shared";
import { BarChart3, Download, Mic, MessagesSquare, Percent, Search, SearchX, Wallet } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { DateRangePicker } from "@/components/date-range-picker";
import { count, PlatformAvatar, usd } from "@/components/platform/meta";
import { BilledShare, UsageTrend } from "@/components/platform/usage-charts";
import { Skeleton as Skullet } from "skullet/react";
import { EmptyState, ErrorState, PageHeader, StatTile } from "@/components/states";
import { TablePager, usePaged } from "@/components/table-pager";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApiQuery } from "@/lib/api";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000));
const minutes = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 1 });
const PRESETS = [7, 30, 90] as const;

// Stands in for the real data so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE_ROW: PlatformUsageRow = { organizationId: "org_sample", name: "Sample organization", costUsd: 4, billedUsd: 5, conversations: 100, messages: 400, voiceMinutes: 20, toolCalls: 30 };
const SAMPLE: PlatformUsage = {
  from: "2026-01-01T00:00:00.000Z",
  to: "2026-01-31T00:00:00.000Z",
  totals: { costUsd: 40, billedUsd: 50, conversations: 1000, messages: 4000, voiceMinutes: 200, toolCalls: 300 },
  organizations: Array.from({ length: 6 }, (_, i) => ({ ...SAMPLE_ROW, organizationId: `org_sample${i}` })),
  top: [SAMPLE_ROW],
  daily: Array.from({ length: 30 }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, billedUsd: 2, costUsd: 1.5, conversations: 30 })),
};

type SortKey = "billedUsd" | "costUsd" | "conversations" | "messages" | "voiceMinutes" | "toolCalls";
const SORTS: Record<SortKey, string> = {
  billedUsd: "Billed",
  costUsd: "Provider cost",
  conversations: "Conversations",
  messages: "AI messages",
  voiceMinutes: "Voice minutes",
  toolCalls: "Tool calls",
};

/** The rows as a CSV file, built in the browser from what is already loaded. */
function downloadCsv(rows: PlatformUsageRow[], from: string, to: string) {
  const cell = (v: string | number | null) => {
    const text = String(v ?? "");
    // Quote everything that could break a cell, and defuse spreadsheet formulas in names.
    return /[",\n]|^[=+\-@]/.test(text) ? `"${text.replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"` : text;
  };
  const header = ["organization_id", "name", "billed_usd", "cost_usd", "conversations", "ai_messages", "voice_minutes", "tool_calls"];
  const lines = rows.map((r) => [r.organizationId, r.name, r.billedUsd.toFixed(2), r.costUsd.toFixed(4), r.conversations, r.messages, r.voiceMinutes, r.toolCalls].map(cell).join(","));
  const url = URL.createObjectURL(new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `platform-usage-${from}-to-${to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function PlatformUsagePage() {
  const [today] = useState(() => isoDay(new Date()));
  // The end date is inclusive in the picker; the API's `to` is exclusive, so a day is added.
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("billedUsd");
  const { data, error, loading, reload } = useApiQuery<PlatformUsage>(`/platform/usage?from=${from}&to=${addDays(to, 1)}`, { keepPrevious: true });
  const preset = to === today ? PRESETS.find((d) => from === addDays(today, -(d - 1))) : undefined;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = (data?.organizations ?? []).filter((r) => !q || (r.name ?? "").toLowerCase().includes(q) || r.organizationId.toLowerCase().includes(q));
    return [...rows].sort((a, b) => b[sort] - a[sort]);
  }, [data, query, sort]);
  const { rows, pager } = usePaged(shown, 20, `${from}:${to}:${query}:${sort}`);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Usage" description="What every organization used and was billed in a date range. Cost is what the platform's providers charged.">
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={preset ? String(preset) : ""}
            onValueChange={(v) => {
              if (!v) return;
              setFrom(addDays(today, -(Number(v) - 1)));
              setTo(today);
            }}
            aria-label="Quick range"
          >
            {/* While a new range loads, the chosen button shows the spinner in place of its label; its width stays, so nothing moves. */}
            {PRESETS.map((d) => (
              <ToggleGroupItem key={d} value={String(d)} className="min-w-18 px-3" aria-busy={loading && preset === d}>
                {loading && preset === d ? <Spinner aria-label={`Loading ${d} days`} /> : `${d} days`}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Label htmlFor="usage-range" className="sr-only">
            Date range
          </Label>
          <DateRangePicker
            id="usage-range"
            from={from}
            to={to}
            onChange={(f, t) => {
              setFrom(f);
              setTo(t);
            }}
          />
          <Button variant="outline" size="sm" disabled={!data || data.organizations.length === 0} onClick={() => data && downloadCsv(shown, from, to)}>
            <Download aria-hidden />
            CSV
          </Button>
        </div>
      </PageHeader>

      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="platform-usage" label="Loading usage">
          {(data) => {
            const t = data.totals;
            const margin = t.billedUsd > 0 ? (t.billedUsd - t.costUsd) / t.billedUsd : null;
            return (
        <div className="flex flex-col gap-6">
          <section aria-label="Totals" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Billed" icon={Wallet} value={usd(t.billedUsd)} hint={`${count(data.organizations.length)} organizations with usage`} />
            <StatTile label="Margin" icon={Percent} value={margin === null ? "—" : `${Math.round(margin * 100)}%`} hint={`${usd(t.billedUsd - t.costUsd)} over ${usd(t.costUsd)} provider cost`} />
            <StatTile label="Conversations" icon={MessagesSquare} value={count(t.conversations)} hint={`${count(t.messages)} AI messages`} />
            <StatTile label="Voice minutes" icon={Mic} value={minutes(t.voiceMinutes)} hint={`${count(t.toolCalls)} tool calls`} />
          </section>

          {data.organizations.length === 0 ? (
            <EmptyState icon={BarChart3} title="No usage in this range" description="Nothing was used or billed. Pick a wider range." />
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-3">
                <div className="lg:col-span-2">
                  <UsageTrend daily={data.daily} />
                </div>
                <BilledShare usage={data} />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <InputGroup className="sm:max-w-sm">
                  <InputGroupAddon>
                    <Search aria-hidden />
                  </InputGroupAddon>
                  <InputGroupInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by name or id" aria-label="Filter organizations" maxLength={200} />
                </InputGroup>
                <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
                  <SelectTrigger size="sm" className="w-44" aria-label="Sort by">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(SORTS) as SortKey[]).map((k) => (
                      <SelectItem key={k} value={k}>
                        Most {SORTS[k].toLowerCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {shown.length === 0 ? (
                <EmptyState icon={SearchX} title="No organizations match" description={`Nothing found for “${query.trim()}”.`}>
                  <Button variant="outline" onClick={() => setQuery("")}>
                    Clear filter
                  </Button>
                </EmptyState>
              ) : (
                <Card className={`gap-0 py-0 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Organization</TableHead>
                        <TableHead className="hidden w-40 md:table-cell">Share of billed</TableHead>
                        <TableHead className="text-right">Billed</TableHead>
                        <TableHead className="hidden text-right md:table-cell">Cost</TableHead>
                        <TableHead className="hidden text-right lg:table-cell">Conversations</TableHead>
                        <TableHead className="hidden text-right xl:table-cell">AI messages</TableHead>
                        <TableHead className="hidden text-right lg:table-cell">Voice min</TableHead>
                        <TableHead className="hidden text-right xl:table-cell">Tool calls</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((r) => {
                        const share = t.billedUsd > 0 ? r.billedUsd / t.billedUsd : 0;
                        const name = r.name ?? "Deleted organization";
                        return (
                          <TableRow key={r.organizationId} className="group">
                            <TableCell className="max-w-64">
                              <Link href={`/platform/organizations/${encodeURIComponent(r.organizationId)}`} className="flex min-w-0 items-center gap-3">
                                <PlatformAvatar name={name} kind="organization" />
                                <span className="flex min-w-0 flex-col">
                                  <span className="truncate font-medium group-hover:underline">{name}</span>
                                  <span className="truncate font-mono text-xs text-muted-foreground">{r.organizationId}</span>
                                </span>
                              </Link>
                            </TableCell>
                            <TableCell className="hidden md:table-cell">
                              <span className="flex items-center gap-2">
                                <Progress value={share * 100} className="h-1.5" aria-label={`${name}: share of billed`} />
                                <span className="w-9 text-right text-xs text-muted-foreground tabular-nums">{Math.round(share * 100)}%</span>
                              </span>
                            </TableCell>
                            <TableCell className="text-right font-medium tabular-nums">{usd(r.billedUsd)}</TableCell>
                            <TableCell className="hidden text-right text-muted-foreground tabular-nums md:table-cell">{usd(r.costUsd)}</TableCell>
                            <TableCell className="hidden text-right tabular-nums lg:table-cell">{count(r.conversations)}</TableCell>
                            <TableCell className="hidden text-right tabular-nums xl:table-cell">{count(r.messages)}</TableCell>
                            <TableCell className="hidden text-right tabular-nums lg:table-cell">{minutes(r.voiceMinutes)}</TableCell>
                            <TableCell className="hidden text-right tabular-nums xl:table-cell">{count(r.toolCalls)}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  <TablePager {...pager} className="px-4 pb-3" />
                </Card>
              )}
            </>
          )}
        </div>
            );
          }}
        </Skullet>
      )}
    </div>
  );
}
