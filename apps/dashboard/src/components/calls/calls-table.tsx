"use client";

import { CALL_STATUSES, type CallPage, type CallStatus, type CallSummary, type EmployeeSummary } from "@workforce/shared";
import { AudioLines, ListChecks, PhoneCall, Search, SearchX } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { RelativeTime } from "@/components/customers/meta";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { TablePager, useCursorPaged } from "@/components/table-pager";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApiQuery } from "@/lib/api";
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

/** Every call of the workspace, newest first, with filters; a row opens the call in a side panel (`?call=`). */
export function CallsTable({ workspaceId }: { workspaceId: string }) {
  const base = `/workspaces/${workspaceId}`;
  const employees = useApiQuery<EmployeeSummary[]>(`${base}/employees`);
  // "See all calls" from an employee's Phone tab arrives with ?employeeId=. The page wraps this table in Suspense.
  const params = useSearchParams();
  const [employeeId, setEmployeeId] = useState<string>(() => params.get("employeeId") ?? ALL);
  const [direction, setDirection] = useState<Direction>(ALL);
  const [mode, setMode] = useState<typeof ALL | "ai" | "bridge">(ALL);
  const [status, setStatus] = useState<typeof ALL | CallStatus>(ALL);
  const [range, setRange] = useState<Range>(ALL);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [openCall, setOpenCall] = useOpenCall();

  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.replace(/\D/g, "")), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const filters = new URLSearchParams();
  if (employeeId !== ALL) filters.set("employeeId", employeeId);
  if (direction !== ALL) filters.set("direction", direction);
  if (mode !== ALL) filters.set("mode", mode);
  if (status !== ALL) filters.set("status", status);
  const from = rangeStart(range);
  if (from) filters.set("from", from);
  if (search) filters.set("q", search);
  const key = filters.toString();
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
        <Select value={employeeId} onValueChange={setEmployeeId}>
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
        <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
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
        <ToggleGroup type="single" variant="outline" size="sm" value={direction} onValueChange={(v) => v && setDirection(v as Direction)} aria-label="Direction">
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
        <ToggleGroup type="single" variant="outline" size="sm" value={mode} onValueChange={(v) => v && setMode(v as typeof mode)} aria-label="Who talked">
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
        <ToggleGroup type="single" variant="outline" size="sm" value={range} onValueChange={(v) => v && setRange(v as Range)} aria-label="Date range">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <ToggleGroupItem key={r} value={r} className="px-3">
              {RANGES[r]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : !data ? (
        <LoadingState rows={6} />
      ) : data.data.length === 0 ? (
        filtered ? (
          <EmptyState icon={SearchX} title="No calls match" description="Try another employee, status, direction or date range.">
            <Button
              variant="outline"
              onClick={() => {
                setEmployeeId(ALL);
                setDirection(ALL);
                setStatus(ALL);
                setRange(ALL);
                setQuery("");
              }}
            >
              Clear filters
            </Button>
          </EmptyState>
        ) : (
          <EmptyState icon={PhoneCall} title="No calls yet" description="Calls appear here once an employee with a phone number takes or makes one." />
        )
      ) : (
        <Card className={`gap-0 py-0 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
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
              {data.data.map((c) => (
                <CallTableRow key={c.id} call={c} onOpen={() => setOpenCall(c.id)} />
              ))}
            </TableBody>
          </Table>
          <TablePager {...pager} className="px-4 pb-3" />
        </Card>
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
