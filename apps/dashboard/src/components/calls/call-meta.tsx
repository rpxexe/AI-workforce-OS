"use client";

import { LEAD_STATUS_LABELS, type CallStatus, type CallSummary, type LeadStatus } from "@workforce/shared";
import { AudioLines, ListChecks, PhoneIncoming, PhoneOutgoing } from "lucide-react";
import { RelativeTime } from "@/components/customers/meta";
import { Badge } from "@/components/ui/badge";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { TONE_DOT, type Tone } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { callTone, formatDuration, statusLabel } from "./call-format";

/** A call's status as a badge with a colored dot (green answered, amber not reached, red failed). */
export function CallStatusBadge({ status, className }: { status: CallStatus; className?: string }) {
  return (
    <Badge variant="outline" className={cn("gap-1.5", className)}>
      <span className={cn("size-1.5 rounded-full", TONE_DOT[callTone(status)])} aria-hidden />
      {statusLabel(status)}
    </Badge>
  );
}

const LEAD_TONE: Record<LeadStatus, Tone> = { interested: "success", callback: "warning", not_interested: "muted", wrong_number: "destructive", no_conversation: "muted" };

/** Phase B: the lead status the post-call analysis gave the call. */
export function LeadStatusBadge({ status, className }: { status: LeadStatus; className?: string }) {
  return (
    <Badge variant="outline" className={cn("gap-1.5", className)}>
      <span className={cn("size-1.5 rounded-full", TONE_DOT[LEAD_TONE[status]])} aria-hidden />
      {LEAD_STATUS_LABELS[status]}
    </Badge>
  );
}

export function DirectionIcon({ direction, className }: { direction: CallSummary["direction"]; className?: string }) {
  const Icon = direction === "INBOUND" ? PhoneIncoming : PhoneOutgoing;
  return <Icon className={cn("size-4 text-muted-foreground", className)} aria-label={direction === "INBOUND" ? "Incoming" : "Outgoing"} />;
}

/** The other party's number: the caller on incoming calls, the called number on outgoing ones. */
export const otherParty = (c: Pick<CallSummary, "direction" | "from" | "to">) => (c.direction === "INBOUND" ? c.from : c.to);

/** One call in a compact list (the employee's Phone tab): who, how it ended, how long, when. */
export function CallRow({ call, onOpen, showEmployee = false }: { call: CallSummary; onOpen: (call: CallSummary) => void; showEmployee?: boolean }) {
  return (
    <Item
      variant="outline"
      size="sm"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(call)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(call);
        }
      }}
      className="cursor-pointer hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
        <ItemMedia variant="icon">
          <DirectionIcon direction={call.direction} />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="flex flex-wrap items-center gap-2">
            <span>{call.customerName ?? "Unknown caller"}</span>
            <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">{otherParty(call)}</span>
          </ItemTitle>
          <ItemDescription className="flex flex-wrap items-center gap-x-2">
            {showEmployee && <span>{call.employeeName}</span>}
            <span className="tabular-nums">{formatDuration(call.durationSec)}</span>
            {call.recorded && <AudioLines className="size-3.5" aria-label="Recorded" />}
            {call.callListId && <ListChecks className="size-3.5" aria-label="From a call list" />}
          </ItemDescription>
        </ItemContent>
        <ItemActions className="flex-col items-end gap-1 text-xs text-muted-foreground">
          <CallStatusBadge status={call.status} />
          <RelativeTime iso={call.createdAt} />
        </ItemActions>
    </Item>
  );
}
