"use client";

import type { CallDetail } from "@workforce/shared";
import { ListChecks, MessagesSquare, PhoneForwarded, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useState, useSyncExternalStore } from "react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { RelativeTime } from "@/components/customers/meta";
import { ErrorState, LoadingState } from "@/components/states";
import { outcomeLabel } from "@/components/employees/number-routing";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/workspace";
import { cn } from "@/lib/utils";
import { formatDuration } from "./call-format";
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

/** One call: who and how it went, the recording, the summary and the transcript as a conversation. */
export function CallView({ workspaceId, callId, onChanged }: { workspaceId: string; callId: string; onChanged?: () => void }) {
  const api = useApi();
  const isAdmin = useIsAdmin();
  const path = `/workspaces/${workspaceId}/calls/${callId}`;
  const detail = useApiQuery<CallDetail>(path);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);

  if (detail.error) return <ErrorState message={detail.error.message} onRetry={detail.reload} />;
  const call = detail.data;
  if (!call) return <LoadingState rows={6} />;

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
      {call.analysisError && (
        <p className="text-xs text-muted-foreground">The after-call analysis failed: {call.analysisError}</p>
      )}

      <ScrollArea className="min-h-0 flex-1 rounded-md border">
        <ol className="flex flex-col gap-3 p-4 text-sm">
          {call.transcript.length === 0 && <li className="text-muted-foreground">Nothing was said.</li>}
          {call.transcript.map((t, i) => {
            const caller = t.speaker === "CUSTOMER";
            return (
              <li key={i} className={cn("flex max-w-[85%] flex-col gap-1", caller ? "self-start" : "items-end self-end")}>
                <span className={cn("rounded-lg px-3 py-2", caller ? "bg-muted" : "bg-primary/10")}>{t.text}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {caller ? (call.customerName ?? "Caller") : t.speaker === "AGENT" ? "Agent" : t.speaker === "SALESPERSON" ? "Salesperson" : call.employeeName} ·{" "}
                  {formatDuration(Math.round(t.offsetMs / 1000))}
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
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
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

