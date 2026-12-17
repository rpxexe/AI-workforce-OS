"use client";

import type { CallDetail } from "@workforce/shared";
import { ChevronDown, ClipboardCheck, Gauge, ListChecks, MessagesSquare, PhoneForwarded, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { RelativeTime } from "@/components/customers/meta";
import { ErrorState, StatTile } from "@/components/states";
import { outcomeLabel } from "@/components/employees/number-routing";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/workspace";
import { cn } from "@/lib/utils";
import { eventLabel, formatDuration, formatSeconds } from "./call-format";
import { LiveMonitor } from "./live-monitor";
import { CallStatusBadge, DirectionIcon, LeadStatusBadge, otherParty } from "./call-meta";
import { Recording } from "./recording";

// Open things live in the URL (`?call=`, `?list=`), written with history.replaceState like the page tabs, so they can be linked.
const EVENT = "urlparamchange";
const subscribe = (notify: () => void) => {
  window.addEventListener("popstate", notify);
  window.addEventListener(EVENT, notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener(EVENT, notify);
  };
};

/** A query-string value and a setter (null removes it), without a navigation. */
export function useUrlParam(name: string) {
  const value = useSyncExternalStore(subscribe, () => new URLSearchParams(window.location.search).get(name), () => null);
  const setValue = useCallback(
    (next: string | null) => {
      const url = new URL(window.location.href);
      if (next) url.searchParams.set(name, next);
      else url.searchParams.delete(name);
      window.history.replaceState(window.history.state, "", url);
      window.dispatchEvent(new Event(EVENT));
    },
    [name],
  );
  return [value, setValue] as const;
}

/** The call opened in `?call=` and a setter (null closes it). */
export const useOpenCall = () => useUrlParam("call");

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE: CallDetail = {
  id: "sample",
  employeeId: "sample",
  direction: "INBOUND",
  status: "COMPLETED",
  from: "+919811000001",
  to: "+919811000002",
  conversationId: "sample",
  customerId: null,
  error: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  answeredAt: null,
  endedAt: null,
  durationSec: 95,
  recorded: false, // a recorded call would fetch its audio
  employeeName: "Sample employee",
  customerName: "Sample caller",
  callListId: null,
  mode: "ai",
  leadStatus: null,
  sentiment: null,
  transfers: [],
  employeeVersion: 1,
  participants: [],
  transcript: Array.from({ length: 6 }, (_, i) => ({
    speaker: i % 2 ? ("CUSTOMER" as const) : ("EMPLOYEE" as const),
    text: i % 2 ? "I would like to book a visit for tomorrow." : "Hello, thank you for calling. How can I help you today?",
    offsetMs: i * 8000,
    interrupted: false,
  })),
  summary: "The caller asked about a visit and agreed on a time for tomorrow.",
  sentimentTrend: null,
  variables: null,
  analyzedAt: null,
  analysisError: null,
  routing: null,
  metadata: null,
  recordingChannels: null,
  events: [],
  latency: null,
  quality: null,
};

/** One call: who and how it went, the recording, the summary and the transcript as a conversation. */
export function CallView({ workspaceId, callId, onChanged }: { workspaceId: string; callId: string; onChanged?: () => void }) {
  const api = useApi();
  const isAdmin = useIsAdmin();
  const path = `/workspaces/${workspaceId}/calls/${callId}`;
  const detail = useApiQuery<CallDetail>(path);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  /** Where the recording is playing, in ms since the call was answered (the transcript's clock); null before it plays. */
  const [nowMs, setNowMs] = useState<number | null>(null);

  if (detail.error) return <ErrorState message={detail.error.message} onRetry={detail.reload} />;
  const call = detail.data ?? SAMPLE;

  /** Plays the recording from a moment of the call. */
  const playFrom = (offsetMs: number) => {
    if (!audio.current) return;
    audio.current.currentTime = offsetMs / 1000;
    void audio.current.play().catch(() => {});
  };
  const canSeek = call.recorded;
  const timeline = call.events.flatMap((e) => {
    const label = eventLabel(e);
    return label ? [{ offsetMs: e.offsetMs, label, type: e.type }] : [];
  });
  // The line being heard: the last one that started before the playing position.
  const current = nowMs === null ? -1 : call.transcript.findLastIndex((t) => t.offsetMs <= nowMs);
  const at = (offsetMs: number, label: string) =>
    canSeek ? (
      <Button variant="link" size="sm" className="h-auto p-0 text-xs text-muted-foreground tabular-nums" onClick={() => playFrom(offsetMs)} aria-label={`Play from ${label}`}>
        {formatDuration(Math.round(offsetMs / 1000))}
      </Button>
    ) : (
      <span className="tabular-nums">{formatDuration(Math.round(offsetMs / 1000))}</span>
    );

  const deleteRecording = () =>
    setConfirm({
      title: "Delete this recording?",
      description: "The audio is deleted for good. The transcript stays.",
      confirmLabel: "Delete recording",
      onConfirm: () =>
        void api(`${path}/recording`, { method: "DELETE", toast: "Recording deleted" })
          .then(() => {
            detail.reload();
            onChanged?.();
          })
          .catch(() => {}),
    });

  return (
    <>
      <Skullet loading={!detail.data} id="call-detail" label="Loading the call" className="skullet-fill flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <DirectionIcon direction={call.direction} />
            <CallStatusBadge status={call.status} />
            {call.mode === "bridge" && <Badge variant="secondary">Bridge</Badge>}
            <span className="tabular-nums">{formatDuration(call.durationSec)}</span>
            <span>{call.employeeName}</span>
            <RelativeTime iso={call.createdAt} />
            {call.callListId && (
              <Link href={`/calls?tab=lists&list=${call.callListId}`} className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
                <ListChecks className="size-3.5" aria-hidden /> Call list
              </Link>
            )}
          </div>

          {call.status === "IN_PROGRESS" && <LiveMonitor workspaceId={workspaceId} callId={callId} onEnded={detail.reload} />}

          {call.error && (
            <Alert variant="destructive">
              <AlertTitle>The call failed</AlertTitle>
              <AlertDescription>{call.error}</AlertDescription>
            </Alert>
          )}

          {call.mode === "bridge" && (call.routing || call.transfers.length > 0) && (
            <Alert>
              <PhoneForwarded aria-hidden />
              <AlertTitle>Bridge</AlertTitle>
              <AlertDescription>
                {call.routing && (
                  <span>
                    Routing webhook: {outcomeLabel(call.routing)}
                    {call.routing.fallback && ` · ${call.routing.fallback === "ai" ? "the AI employee answered" : "callback message"}`}
                  </span>
                )}
                {call.transfers.map((t) => (
                  <span key={t.id} className="tabular-nums">
                    Salesperson {t.salespersonId ? `${t.salespersonId} (${t.to})` : t.to}: {t.status.toLowerCase().replace("_", " ")}
                    {t.talkSec !== null && `, talked ${formatDuration(t.talkSec)}`}
                  </span>
                ))}
              </AlertDescription>
            </Alert>
          )}

          {call.recorded && (
            <div className="flex flex-wrap items-center gap-2">
              <Recording
                path={`${path}/recording`}
                audioRef={audio}
                onTime={setNowMs}
                markers={timeline.filter((e) => e.type !== "tts_first_audio" && e.type !== "noise")}
                channels={call.recordingChannels === 2 ? (call.direction === "INBOUND" ? ["Caller", "Salesperson"] : ["Salesperson", "Customer"]) : undefined}
              />
              {isAdmin && (
                <Button size="sm" variant="ghost" onClick={deleteRecording}>
                  Delete recording
                </Button>
              )}
            </div>
          )}

          {(call.summary || call.leadStatus) && (
            <Alert>
              <Sparkles aria-hidden />
              <AlertTitle className="flex flex-wrap items-center gap-2">
                Summary
                {call.leadStatus && <LeadStatusBadge status={call.leadStatus} />}
                {call.sentiment && (
                  <Badge variant="outline" className="capitalize">
                    {call.sentiment}
                    {call.sentimentTrend && `, ${call.sentimentTrend}`}
                  </Badge>
                )}
              </AlertTitle>
              <AlertDescription className="flex flex-col gap-2">
                {call.summary && <p>{call.summary}</p>}
                {call.variables && Object.keys(call.variables).length > 0 && (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                    {Object.entries(call.variables).map(([key, value]) => (
                      <div key={key} className="contents">
                        <dt className="font-mono text-muted-foreground">{key}</dt>
                        <dd>{value === null ? <span className="text-muted-foreground">not given</span> : String(value)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </AlertDescription>
            </Alert>
          )}
          {call.latency && (
            <div className="grid grid-cols-3 gap-2">
              <StatTile icon={Gauge} label="Typical answer" value={formatSeconds(call.latency.p50Ms)} hint="Half of the answers started faster than this, from the caller's last word." />
              <StatTile label="Slowest 5%" value={formatSeconds(call.latency.p95Ms)} hint={`Slowest answer: ${formatSeconds(call.latency.maxMs)}`} />
              <StatTile label="Answers" value={call.latency.turns} />
            </div>
          )}

          {call.quality && (
            <Alert variant={call.quality.passed === false ? "destructive" : "default"}>
              <ClipboardCheck aria-hidden />
              <AlertTitle className="flex flex-wrap items-center gap-2">
                Quality score {call.quality.score ?? "—"}
                <Badge variant={call.quality.passed === false ? "destructive" : "secondary"}>{call.quality.passed === false ? "Needs work" : "Passed"}</Badge>
              </AlertTitle>
              <AlertDescription>
                <ul className="flex flex-col gap-1">
                  {call.quality.results
                    .filter((r) => r.passed === false)
                    .map((r, i) => (
                      <li key={i}>
                        <span className="font-medium">{r.evaluator}</span> ({r.score ?? "—"}): {r.reason}
                      </li>
                    ))}
                  {call.quality.passed !== false && <li>Every check passed. Failed checks across calls become suggestions under Improvements.</li>}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          {timeline.length > 0 && (
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm" className="group -ml-2 self-start">
                  Timeline ({timeline.length}) <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" aria-hidden />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ol className="flex flex-col gap-1 pt-1 text-sm">
                  {timeline.map((e, i) => (
                    <li key={i} className="flex gap-3">
                      <span className="w-12 shrink-0 text-xs">{at(e.offsetMs, e.label)}</span>
                      <span>{e.label}</span>
                    </li>
                  ))}
                </ol>
              </CollapsibleContent>
            </Collapsible>
          )}

          {call.analysisError && (
            <p className="text-xs text-muted-foreground">The after-call analysis failed: {call.analysisError}</p>
          )}

          <ScrollArea className="min-h-0 flex-1 rounded-md border">
            <ol className="flex flex-col gap-3 p-4 text-sm">
              {call.transcript.length === 0 && <li className="text-muted-foreground">Nothing was said.</li>}
              {call.transcript.map((t, i) => {
                const caller = t.speaker === "CUSTOMER";
                return (
                  <li key={i} className={cn("flex max-w-[85%] flex-col gap-1", caller ? "self-start" : "items-end self-end")} aria-current={i === current ? "true" : undefined}>
                    <span className={cn("rounded-lg px-3 py-2", caller ? "bg-muted" : "bg-primary/10", i === current && "ring-2 ring-primary")}>{t.text}</span>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                      {caller ? (call.customerName ?? "Caller") : t.speaker === "AGENT" ? "Agent" : t.speaker === "SALESPERSON" ? "Salesperson" : call.employeeName} ·{" "}
                      {at(t.offsetMs, t.text.slice(0, 40))}
                      {t.interrupted && " · interrupted"}
                    </span>
                  </li>
                );
              })}
            </ol>
          </ScrollArea>

          {call.conversationId && (
            <Button asChild variant="outline" size="sm" className="self-start">
              <Link href={`/conversations/${call.conversationId}`}>
                <MessagesSquare aria-hidden /> Open conversation
              </Link>
            </Button>
          )}
        </div>
      </Skullet>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}

/** The call view in a side panel; open while `callId` is set. */
export function CallSheet({
  workspaceId,
  callId,
  title,
  onClose,
  onChanged,
}: {
  workspaceId: string;
  callId: string | null;
  /** Shown before the call loads (e.g. the number from the list row). */
  title?: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  return (
    <Sheet open={callId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{title ?? "Call"}</SheetTitle>
          <SheetDescription className="sr-only">Recording, summary and transcript of the call</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">{callId && <CallView workspaceId={workspaceId} callId={callId} onChanged={onChanged} />}</div>
      </SheetContent>
    </Sheet>
  );
}

/** The sheet title for a call row: name and number. */
export const callTitle = (c: Parameters<typeof otherParty>[0] & { customerName: string | null }) => `${c.customerName ?? "Unknown caller"} · ${otherParty(c)}`;

