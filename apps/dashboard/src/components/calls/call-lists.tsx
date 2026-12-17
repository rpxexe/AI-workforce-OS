"use client";

import type { CallEntryStatus, CallListDetail, CallListEntryInfo, CallListStatus, CallListSummary } from "@workforce/shared";
import { ArrowLeft, CircleCheck, CircleSlash, Clock, ListChecks, Pause, Phone, PhoneMissed, Play, Plus, RotateCcw, Trash2, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { hoursSummary } from "@/components/employees/helpers";
import { RelativeTime } from "@/components/customers/meta";
import { EmptyState, ErrorState, StatTile } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApi, useApiQuery } from "@/lib/api";
import { TONE_DOT, type Tone } from "@/lib/status-badge";
import { useIsAdmin } from "@/lib/workspace";
import { cn } from "@/lib/utils";
import { CallSheet, useOpenCall, useUrlParam } from "./call-view";
import { NewCallList } from "./new-call-list";

const LIST_TONE: Record<CallListStatus, Tone> = { DRAFT: "muted", RUNNING: "success", PAUSED: "warning", COMPLETED: "muted", CANCELED: "muted" };
const LIST_LABEL: Record<CallListStatus, string> = { DRAFT: "Draft", RUNNING: "Calling", PAUSED: "Paused", COMPLETED: "Done", CANCELED: "Canceled" };
const ENTRY: Record<CallEntryStatus, { label: string; tone: Tone }> = {
  PENDING: { label: "Waiting", tone: "muted" },
  CALLING: { label: "Calling", tone: "success" },
  REACHED: { label: "Reached", tone: "success" },
  MESSAGE_LEFT: { label: "Message left", tone: "success" },
  NOT_REACHED: { label: "Not reached", tone: "warning" },
  FAILED: { label: "Failed", tone: "destructive" },
  SKIPPED: { label: "Skipped", tone: "muted" },
};
const REASON_LABEL: Record<string, string> = {
  voicemail: "Voicemail",
  busy: "Busy",
  no_answer: "No answer",
  no_result: "No result",
  no_conversation: "No conversation",
  callback: "Asked to call back",
};
const SKIP_LABEL = { called_before: "Called before", duplicate: "Duplicate", invalid_number: "Invalid number" } as const;

export function Dot({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <Badge variant="outline" className="gap-1.5">
      <span className={cn("size-1.5 rounded-full", TONE_DOT[tone])} aria-hidden />
      {children}
    </Badge>
  );
}

/** Rows that have an outcome (or will not be called), out of all rows. */
/** Where calls are allowed: the list's own window ("Sat 10:00–12:00 Asia/Kolkata"), else the employee's hours. */
const windowText = (l: CallListSummary) =>
  l.window ? `Calls ${hoursSummary(l.window.days).filter((h) => h.open).map((h) => `${h.days} ${h.hours}`).join(", ") || "never"} ${l.window.timezone}` : "Employee's working hours";
const settled = (l: CallListSummary) => l.counts.REACHED + l.counts.MESSAGE_LEFT + l.counts.NOT_REACHED + l.counts.FAILED + l.counts.SKIPPED;

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE_LISTS: CallListSummary[] = Array.from({ length: 5 }, (_, i) => ({
  id: `sample-${i}`,
  name: "Sample call list",
  employeeId: "sample",
  employeeName: "Sample employee",
  phoneNumberIds: [],
  maxAttempts: 3,
  retryAfterMinutes: 60,
  window: null,
  status: "COMPLETED",
  pauseReason: null,
  maxConcurrent: 1,
  skipCalledWithinDays: null,
  retryMinutes: [],
  retryNoConversation: false,
  bestTimeRetry: false,
  rescheduleCallbacks: false,
  dailyCapPerNumber: null,
  maxInFlight: null,
  budgetUsd: null,
  spentUsd: null,
  counts: { PENDING: 10, CALLING: 0, REACHED: 30, MESSAGE_LEFT: 0, NOT_REACHED: 8, FAILED: 1, SKIPPED: 1 },
  total: 50,
  createdAt: "2026-01-01T00:00:00.000Z",
  startedAt: null,
  completedAt: null,
}));
const SAMPLE_LIST: CallListDetail = {
  ...SAMPLE_LISTS[0]!,
  waitingForHours: false,
  entries: Array.from({ length: 8 }, (_, i) => ({
    id: `sample-${i}`,
    row: i + 1,
    phone: "+919811000001",
    name: "Sample lead",
    location: "Mumbai",
    budget: "50 lakh",
    data: null,
    status: "REACHED",
    skipReason: null,
    previousCall: null,
    callId: null,
    error: null,
    attempts: 1,
    retryAt: null,
    reason: null,
  })),
};

/** The Call lists tab: the lists, or one list when `?list=` is set. */
export function CallLists({ workspaceId }: { workspaceId: string }) {
  const [listId, setListId] = useUrlParam("list");
  const [creating, setCreating] = useState(false);
  const isAdmin = useIsAdmin();
  const lists = useApiQuery<CallListSummary[]>(listId ? null : `/workspaces/${workspaceId}/call-lists`);

  if (listId) return <CallListView workspaceId={workspaceId} id={listId} onBack={() => setListId(null)} />;

  const add = isAdmin && (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden /> New call list
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      {lists.error ? (
        <ErrorState message={lists.error.message} onRetry={lists.reload} />
      ) : lists.data?.length === 0 ? (
        <EmptyState icon={ListChecks} title="No call lists yet" description="Upload a sheet of leads and an AI employee calls them one by one, during its working hours.">
          {add}
        </EmptyState>
      ) : (
        <>
          <div className="flex justify-end">{add}</div>
          <Skullet data={lists.data} sample={SAMPLE_LISTS} id="call-lists" label="Loading call lists">
            {(rows) => (
              <Card className="gap-0 py-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>List</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="hidden md:table-cell">Progress</TableHead>
                      <TableHead className="hidden lg:table-cell">Reached</TableHead>
                      <TableHead className="text-right">Created</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((l) => (
                      <TableRow
                        key={l.id}
                        className="cursor-pointer"
                        role="button"
                        tabIndex={0}
                        onClick={() => setListId(l.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setListId(l.id);
                          }
                        }}
                      >
                        <TableCell>
                          <span className="flex flex-col">
                            <span className="font-medium">{l.name}</span>
                            <span className="text-xs text-muted-foreground">{l.employeeName}</span>
                          </span>
                        </TableCell>
                        <TableCell>
                          <Dot tone={LIST_TONE[l.status]}>{LIST_LABEL[l.status]}</Dot>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <span className="flex items-center gap-2">
                            <Progress value={l.total ? (settled(l) / l.total) * 100 : 0} className="w-24" aria-label="Progress" />
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {settled(l)}/{l.total}
                            </span>
                          </span>
                        </TableCell>
                        <TableCell className="hidden tabular-nums lg:table-cell">{l.counts.REACHED + l.counts.MESSAGE_LEFT}</TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          <RelativeTime iso={l.createdAt} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            )}
          </Skullet>
        </>
      )}
      <NewCallList
        workspaceId={workspaceId}
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          setListId(id);
        }}
      />
    </div>
  );
}

type EntryFilter = "all" | "open" | "REACHED" | "NOT_REACHED" | "FAILED" | "SKIPPED";
const FILTERS: Record<EntryFilter, { label: string; keep: (e: CallListEntryInfo) => boolean }> = {
  all: { label: "All", keep: () => true },
  open: { label: "Waiting", keep: (e) => e.status === "PENDING" || e.status === "CALLING" },
  REACHED: { label: "Reached", keep: (e) => e.status === "REACHED" || e.status === "MESSAGE_LEFT" },
  NOT_REACHED: { label: "Not reached", keep: (e) => e.status === "NOT_REACHED" },
  FAILED: { label: "Failed", keep: (e) => e.status === "FAILED" },
  SKIPPED: { label: "Skipped", keep: (e) => e.status === "SKIPPED" },
};

/** One list: its controls, progress and rows; a row's call opens in the side panel. */
function CallListView({ workspaceId, id, onBack }: { workspaceId: string; id: string; onBack: () => void }) {
  const api = useApi();
  const isAdmin = useIsAdmin();
  const path = `/workspaces/${workspaceId}/call-lists/${id}`;
  const detail = useApiQuery<CallListDetail>(path);
  const [filter, setFilter] = useState<EntryFilter>("all");
  const [openCall, setOpenCall] = useOpenCall();
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const running = detail.data?.status === "RUNNING";
  const { reload } = detail;

  // The sweep dials every minute: refresh while calls go out.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [running, reload]);

  if (detail.error) return <ErrorState message={detail.error.message} onRetry={reload} />;
  const list = detail.data ?? SAMPLE_LIST;

  const act = async (action: "start" | "pause" | "cancel" | "retry", success: string) => {
    setBusy(true);
    try {
      detail.setData(await api<CallListDetail>(`${path}/${action}`, { method: "POST", toast: success }));
    } catch {
      // The toast in useApi says why.
    } finally {
      setBusy(false);
    }
  };
  const remove = () =>
    setConfirm({
      title: `Delete “${list.name}”?`,
      description: "The list and its rows are deleted. The calls it made stay in the call log.",
      confirmLabel: "Delete list",
      onConfirm: () => void api(path, { method: "DELETE", toast: "Call list deleted" }).then(onBack).catch(() => {}),
    });
  const retryable = list.counts.NOT_REACHED + list.counts.FAILED;
  const rows = list.entries.filter(FILTERS[filter].keep);

  return (
    <>
      <Skullet loading={!detail.data} id="call-list-detail" label="Loading the call list">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back to call lists">
                <ArrowLeft aria-hidden />
              </Button>
              <div className="flex flex-col">
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  {list.name} <Dot tone={LIST_TONE[list.status]}>{LIST_LABEL[list.status]}</Dot>
                </h2>
                <p className="text-sm text-muted-foreground">
                  {list.employeeName} · {windowText(list)} · up to {list.maxConcurrent} at a time per number{list.maxInFlight ? ` (${list.maxInFlight} for the list)` : ""}
                  {list.dailyCapPerNumber ? ` · ${list.dailyCapPerNumber} calls per number a day` : ""}{list.skipCalledWithinDays ? ` · skips numbers answered in the last ${list.skipCalledWithinDays} days` : ""}
                </p>
              </div>
            </div>
            {isAdmin && (
              <div className="flex flex-wrap gap-2">
                {(list.status === "DRAFT" || list.status === "PAUSED") && (
                  <Button onClick={() => void act("start", list.status === "DRAFT" ? "Calling has started" : "Calling resumed")} disabled={busy}>
                    <Play aria-hidden /> {list.status === "DRAFT" ? "Start calling" : "Resume"}
                  </Button>
                )}
                {running && (
                  <Button variant="outline" onClick={() => void act("pause", "Paused: no new calls go out")} disabled={busy}>
                    <Pause aria-hidden /> Pause
                  </Button>
                )}
                {retryable > 0 && list.status !== "CANCELED" && (
                  <Button variant="outline" onClick={() => void act("retry", "Not-reached and failed leads are queued again")} disabled={busy}>
                    <RotateCcw aria-hidden /> Retry {retryable}
                  </Button>
                )}
                {(list.status === "DRAFT" || running || list.status === "PAUSED") && (
                  <Button variant="ghost" onClick={() => void act("cancel", "Call list canceled")} disabled={busy}>
                    <X aria-hidden /> Cancel
                  </Button>
                )}
                {!running && (
                  <Button variant="ghost" onClick={remove} disabled={busy} aria-label="Delete list">
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>
            )}
          </div>

          {list.status === "PAUSED" && list.pauseReason && (
            <Alert variant="destructive">
              <TriangleAlert aria-hidden />
              <AlertTitle>Calling paused</AlertTitle>
              <AlertDescription>{list.pauseReason} Fix this, then resume.</AlertDescription>
            </Alert>
          )}
          {list.waitingForHours && (
            <Alert>
              <Clock aria-hidden />
              <AlertTitle>Waiting for working hours</AlertTitle>
              <AlertDescription>{list.window ? "Calls go out only during this list's calling window." : <>Calls go out only during {list.employeeName}&apos;s working hours, set on its Settings tab.</>}</AlertDescription>
            </Alert>
          )}

          {(list.budgetUsd !== null || list.spentUsd !== null) && <Budget list={list} path={path} editable={isAdmin} onSaved={detail.setData} />}

          <section aria-label="Call list progress" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatTile label="Waiting" icon={Clock} value={list.counts.PENDING} />
            <StatTile label="Calling" icon={Phone} value={list.counts.CALLING} />
            <StatTile label="Reached" icon={CircleCheck} value={list.counts.REACHED + list.counts.MESSAGE_LEFT} />
            <StatTile label="Not reached" icon={PhoneMissed} value={list.counts.NOT_REACHED} />
            <StatTile label="Failed" icon={TriangleAlert} value={list.counts.FAILED} />
            <StatTile label="Skipped" icon={CircleSlash} value={list.counts.SKIPPED} />
          </section>

          <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={(v) => v && setFilter(v as EntryFilter)} aria-label="Filter leads" className="flex-wrap">
            {(Object.keys(FILTERS) as EntryFilter[]).map((k) => (
              <ToggleGroupItem key={k} value={k} className="px-3">
                {FILTERS[k].label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <Card className="gap-0 py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-14">Row</TableHead>
                  <TableHead>Lead</TableHead>
                  <TableHead className="hidden md:table-cell">Location</TableHead>
                  <TableHead className="hidden md:table-cell">Budget</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-muted-foreground">
                      No leads here.
                    </TableCell>
                  </TableRow>
                )}
                {rows.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="text-muted-foreground tabular-nums">{e.row}</TableCell>
                    <TableCell>
                      <span className="flex flex-col">
                        <span>{e.name ?? "—"}</span>
                        <span className="font-mono text-xs text-muted-foreground">{e.phone}</span>
                      </span>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{e.location ?? "—"}</TableCell>
                    <TableCell className="hidden md:table-cell">{e.budget ?? "—"}</TableCell>
                    <TableCell>
                      <span className="flex flex-wrap items-center gap-2">
                        <Dot tone={ENTRY[e.status].tone}>{e.skipReason ? SKIP_LABEL[e.skipReason] : ENTRY[e.status].label}</Dot>
                        {e.previousCall && (
                          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setOpenCall(e.previousCall!.id)}>
                            {new Date(e.previousCall.createdAt).toLocaleDateString()}
                          </Button>
                        )}
                        {e.callId && (
                          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setOpenCall(e.callId)}>
                            Open call
                          </Button>
                        )}
                        {e.reason && e.status !== "REACHED" && <Badge variant="secondary">{REASON_LABEL[e.reason] ?? e.reason}</Badge>}
                        {e.attempts > 1 || e.retryAt ? <span className="text-xs text-muted-foreground">Tries {e.attempts}/{list.maxAttempts}</span> : null}
                        {e.status === "PENDING" && e.retryAt && <span className="text-xs text-muted-foreground">Next try {new Date(e.retryAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</span>}
                        {e.error && <span className="text-xs text-destructive">{e.error}</span>}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </div>
      </Skullet>
      <CallSheet workspaceId={workspaceId} callId={openCall} onClose={() => setOpenCall(null)} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}

/** What the list's calls cost so far, against its budget; admins change the budget here (then resume a paused list). */
function Budget({ list, path, editable, onSaved }: { list: CallListDetail; path: string; editable: boolean; onSaved: (d: CallListDetail) => void }) {
  const api = useApi();
  const [value, setValue] = useState(list.budgetUsd?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const parsed = value.trim() === "" ? null : Number(value);
  const valid = parsed === null || (Number.isFinite(parsed) && parsed >= 0.01);
  const save = async () => {
    setBusy(true);
    try {
      onSaved(await api<CallListDetail>(path, { method: "PATCH", body: { budgetUsd: parsed }, toast: "Budget saved" }));
    } catch {
      // The toast in useApi says why.
    } finally {
      setBusy(false);
    }
  };
  const spent = list.spentUsd;
  return (
    <Card className="py-4">
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-sm">
            {spent === null ? "Spend is not known: no call price is set." : `Spent $${spent.toFixed(2)}`}
            {list.budgetUsd !== null && <span className="text-muted-foreground">{` of $${list.budgetUsd.toFixed(2)} budget`}</span>}
          </p>
          {spent !== null && list.budgetUsd !== null && <Progress value={Math.min(100, (spent / list.budgetUsd) * 100)} aria-label="Budget used" />}
        </div>
        {editable && spent !== null && (
          <div className="flex items-center gap-2">
            <Input type="number" min={0.01} step="0.01" value={value} onChange={(e) => setValue(e.target.value)} placeholder="No limit" aria-label="Budget in USD" className="w-32" aria-invalid={!valid} />
            <Button variant="outline" onClick={() => void save()} disabled={busy || !valid || parsed === list.budgetUsd}>
              Save budget
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
