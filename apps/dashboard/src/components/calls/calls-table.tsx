"use client";

import { CALL_STATUSES, type CallPage, type CallStatus, type CallSummary, type EmployeeSummary } from "@workforce/shared";
import { AudioLines, Download, ListChecks, PhoneCall, Search, SearchX } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useEffect, useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { RelativeTime } from "@/components/customers/meta";
import { EmptyState, ErrorState } from "@/components/states";
import { TablePager, useCursorPaged } from "@/components/table-pager";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/workspace";
import { MoreFilters, SavedViews, type ViewFilters } from "./call-filters";
import { formatDuration, statusLabel } from "./call-format";
import { CallStatusBadge, DirectionIcon, LeadStatusBadge, otherParty } from "./call-meta";
import { CallSheet, callTitle, useOpenCall } from "./call-view";

const ALL = "all";
type Direction = typeof ALL | "INBOUND" | "OUTBOUND";
type Range = typeof ALL | "today" | "7" | "30";
const RANGES: Record<Range, string> = { all: "All time", today: "Today", "7": "7 days", "30": "30 days" };

/** The start of a range, as an ISO date the API reads (`from`, inclusive). */
function rangeStart(range: Range, now = new Date()): string | null {
  if (range === ALL) return null;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (range !== "today") start.setDate(start.getDate() - (Number(range) - 1));
  return start.toISOString();
}

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE: CallPage = {
  data: Array.from({ length: 8 }, (_, i) => ({
    id: `sample-${i}`,
    employeeId: "sample",
    direction: "INBOUND",
    status: "COMPLETED",
    from: "+919811000001",
    to: "+919811000002",
    conversationId: null,
    customerId: null,
    error: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    answeredAt: null,
    endedAt: null,
    durationSec: 95,
    recorded: false,
    employeeName: "Sample employee",
    customerName: "Sample caller",
    callListId: null,
    mode: "ai",
    leadStatus: null,
    sentiment: null,
  })),
  nextCursor: null,
  prevCursor: null,
};

/** Every call of the workspace, newest first, with filters; a row opens the call in a side panel (`?call=`). */
export function CallsTable({ workspaceId }: { workspaceId: string }) {
  const base = `/workspaces/${workspaceId}`;
  const employees = useApiQuery<EmployeeSummary[]>(`${base}/employees`);
  // "See all calls" from an employee's Phone tab arrives with ?employeeId=. The page wraps this table in Suspense.
  const params = useSearchParams();
  const api = useApi();
  const isAdmin = useIsAdmin();
  /** Every filter, as a saved view keeps it; unset keys are "all". */
  const [view, setView] = useState<ViewFilters>(() => (params.get("employeeId") ? { employeeId: params.get("employeeId")! } : {}));
  const set = (key: keyof ViewFilters, value: string) => setView((v) => ({ ...v, [key]: value === ALL ? undefined : value }));
  const employeeId = view.employeeId ?? ALL;
  const direction = (view.direction ?? ALL) as Direction;
  const mode = (view.mode ?? ALL) as typeof ALL | "ai" | "bridge";
  const status = (view.status ?? ALL) as typeof ALL | CallStatus;
  const range = (view.range ?? ALL) as Range;
  const [query, setQuery] = useState("");
  const [exporting, setExporting] = useState(false);
  const [openCall, setOpenCall] = useOpenCall();

  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    const timer = setTimeout(() => setView((v) => ({ ...v, q: query.replace(/\D/g, "") || undefined })), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const applyView = (next: ViewFilters) => {
    setView(next);
    setQuery(next.q ?? "");
  };

  const filters = new URLSearchParams();
  for (const [k, v] of Object.entries(view)) if (v && k !== "range") filters.set(k, v);
  const from = rangeStart(range);
  if (from) filters.set("from", from);
  const key = filters.toString();
  const exportCsv = async () => {
    setExporting(true);
    try {
      const blob = await api<Blob>(`${base}/calls/export?${key}`, { blob: true });
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement("a"), { href: url, download: `calls-${new Date().toISOString().slice(0, 10)}.csv` }).click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not export the calls. Try again.");
    } finally {
      setExporting(false);
    }
  };
  const paged = useCursorPaged(key);
  const { data, error, loading, reload } = useApiQuery<CallPage>(`${base}/calls?${key}${key ? "&" : ""}${paged.query}`, { keepPrevious: true });
  const pager = paged.pager({
    nextCursor: loading ? null : (data?.nextCursor ?? null),
    prevCursor: loading ? null : (data?.prevCursor ?? null),
    rows: loading ? 1 : (data?.data.length ?? 1),
  });
  const filtered = key !== "";
  const openRow = data?.data.find((c) => c.id === openCall);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <InputGroup className="sm:max-w-56">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput type="search" inputMode="tel" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a number" aria-label="Search calls by number" maxLength={40} />
        </InputGroup>
        <Select value={employeeId} onValueChange={(v) => set("employeeId", v)}>
          <SelectTrigger className="w-44" aria-label="Employee">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All employees</SelectItem>
            {(employees.data ?? []).map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => set("status", v)}>
          <SelectTrigger className="w-40" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any status</SelectItem>
            {CALL_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {statusLabel(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup type="single" variant="outline" size="sm" value={direction} onValueChange={(v) => v && set("direction", v)} aria-label="Direction">
          <ToggleGroupItem value={ALL} className="px-3">
            All
          </ToggleGroupItem>
          <ToggleGroupItem value="INBOUND" className="px-3">
            Incoming
          </ToggleGroupItem>
          <ToggleGroupItem value="OUTBOUND" className="px-3">
            Outgoing
          </ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup type="single" variant="outline" size="sm" value={mode} onValueChange={(v) => v && set("mode", v)} aria-label="Who talked">
          <ToggleGroupItem value={ALL} className="px-3">
            Any
          </ToggleGroupItem>
          <ToggleGroupItem value="ai" className="px-3">
            AI
          </ToggleGroupItem>
          <ToggleGroupItem value="bridge" className="px-3">
            Bridge
          </ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup type="single" variant="outline" size="sm" value={range} onValueChange={(v) => v && set("range", v)} aria-label="Date range">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <ToggleGroupItem key={r} value={r} className="px-3">
              {RANGES[r]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <MoreFilters value={view} onChange={applyView} />
        <SavedViews workspaceId={workspaceId} value={view} onApply={applyView} />
        {isAdmin && (
          <Button variant="outline" size="sm" onClick={() => void exportCsv()} disabled={exporting}>
            <Download aria-hidden /> Export
          </Button>
        )}
      </div>

      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : data?.data.length === 0 ? (
        filtered ? (
          <EmptyState icon={SearchX} title="No calls match" description="Try other filters, or clear them.">
            <Button
              variant="outline"
              onClick={() => applyView({})}
            >
              Clear filters
            </Button>
          </EmptyState>
        ) : (
          <EmptyState icon={PhoneCall} title="No calls yet" description="Calls appear here once an employee with a phone number takes or makes one." />
        )
      ) : (
        <Skullet data={data} sample={SAMPLE} id="calls-list" label="Loading calls">
          {(page) => (
            <Card className={`gap-0 py-0 ${loading && data ? "opacity-60" : ""}`} aria-busy={loading}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Caller</TableHead>
                    <TableHead className="hidden md:table-cell">Employee</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden sm:table-cell">Duration</TableHead>
                    <TableHead className="text-right">When</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.data.map((c) => (
                    <CallTableRow key={c.id} call={c} onOpen={() => setOpenCall(c.id)} />
                  ))}
                </TableBody>
              </Table>
              <TablePager {...pager} className="px-4 pb-3" />
            </Card>
          )}
        </Skullet>
      )}
      <CallSheet workspaceId={workspaceId} callId={openCall} title={openRow && callTitle(openRow)} onClose={() => setOpenCall(null)} onChanged={reload} />
    </div>
  );
}

function CallTableRow({ call, onOpen }: { call: CallSummary; onOpen: () => void }) {
  return (
    <TableRow
      className="cursor-pointer"
      tabIndex={0}
      role="button"
      aria-label={`Open the call with ${callTitle(call)}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <TableCell className="max-w-64">
        <span className="flex min-w-0 items-center gap-3">
          <DirectionIcon direction={call.direction} className="shrink-0" />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{call.customerName ?? "Unknown caller"}</span>
            <span className="truncate font-mono text-xs text-muted-foreground tabular-nums">{otherParty(call)}</span>
          </span>
        </span>
      </TableCell>
      <TableCell className="hidden text-muted-foreground md:table-cell">{call.employeeName}</TableCell>
      <TableCell>
        <span className="flex items-center gap-2">
          <CallStatusBadge status={call.status} />
          {call.leadStatus && call.leadStatus !== "no_conversation" && <LeadStatusBadge status={call.leadStatus} className="hidden lg:inline-flex" />}
          {call.recorded && <AudioLines className="size-3.5 text-muted-foreground" aria-label="Recorded" />}
          {call.callListId && <ListChecks className="size-3.5 text-muted-foreground" aria-label="From a call list" />}
        </span>
      </TableCell>
      <TableCell className="hidden text-muted-foreground tabular-nums sm:table-cell">{formatDuration(call.durationSec)}</TableCell>
      <TableCell className="text-right text-muted-foreground">
        <RelativeTime iso={call.createdAt} />
      </TableCell>
    </TableRow>
  );
}
