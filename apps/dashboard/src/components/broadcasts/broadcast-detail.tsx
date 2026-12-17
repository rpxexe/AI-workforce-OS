"use client";

import type { BroadcastDetail, BroadcastRecipientStatus } from "@workforce/shared";
import { ArrowLeft, CheckCheck, CircleSlash, Clock, Eye, MessageSquareReply, Pause, Play, Send, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { Dot } from "@/components/calls/call-lists";
import { ErrorState, StatTile } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApi, useApiQuery } from "@/lib/api";
import type { Tone } from "@/lib/status-badge";
import { useIsAdmin } from "@/lib/workspace";
import { BROADCAST_LABEL, BROADCAST_TONE, handled, SAMPLE_BROADCASTS } from "./broadcast-list";

const ROW: Record<BroadcastRecipientStatus, { label: string; tone: Tone }> = {
  QUEUED: { label: "Waiting", tone: "muted" },
  SENDING: { label: "Sending", tone: "success" },
  SENT: { label: "Sent", tone: "success" },
  DELIVERED: { label: "Delivered", tone: "success" },
  READ: { label: "Read", tone: "success" },
  REPLIED: { label: "Replied", tone: "success" },
  FAILED: { label: "Failed", tone: "destructive" },
  SKIPPED: { label: "Skipped", tone: "muted" },
};
const SKIP_LABEL = { invalid_number: "Invalid number", opted_out: "Opted out", duplicate: "Duplicate" } as const;
const SHOWN = 200;

/** One broadcast: its controls, counts and recipients. */
export function BroadcastDetailView({ workspaceId, id, onBack }: { workspaceId: string; id: string; onBack: () => void }) {
  const api = useApi();
  const isAdmin = useIsAdmin();
  const path = `/workspaces/${workspaceId}/broadcasts/${id}`;
  const detail = useApiQuery<BroadcastDetail>(path);
  const [busy, setBusy] = useState(false);
  const sending = detail.data?.status === "SENDING";
  const { reload } = detail;

  // The sweep sends every minute: refresh while messages go out.
  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [sending, reload]);

  if (detail.error) return <ErrorState message={detail.error.message} onRetry={reload} />;
  // Stands in for the real broadcast while it loads, for the shape of the skeleton; never shown as data.
  const b: BroadcastDetail = detail.data ?? {
    ...SAMPLE_BROADCASTS[0]!,
    recipients: Array.from({ length: 8 }, (_, i) => ({ id: `sample-${i}`, phone: "+919811000001", data: {}, status: "DELIVERED", skipReason: null, error: null, sentAt: null })),
  };

  const act = async (action: "launch" | "pause" | "resume" | "cancel", success: string) => {
    setBusy(true);
    try {
      detail.setData(await api<BroadcastDetail>(`${path}/${action}`, { method: "POST", toast: success }));
    } catch {
      // The toast in useApi says why.
    } finally {
      setBusy(false);
    }
  };
  const c = b.counts;
  return (
    <Skullet loading={!detail.data} id="broadcast-detail" label="Loading the broadcast">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back to broadcasts">
              <ArrowLeft aria-hidden />
            </Button>
            <div className="flex flex-col">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                {b.name} <Dot tone={BROADCAST_TONE[b.status]}>{BROADCAST_LABEL[b.status]}</Dot>
              </h2>
              <p className="text-sm text-muted-foreground">
                {b.employeeName} · template {b.template.name} ({b.template.language}, {b.template.category}) · up to {b.dailyLimit.toLocaleString()} a day · estimated ${b.estimatedCostUsd.toFixed(2)}
              </p>
            </div>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              {b.status === "DRAFT" && (
                <Button onClick={() => void act("launch", "Broadcast launched")} disabled={busy}>
                  <Play aria-hidden /> Launch
                </Button>
              )}
              {b.status === "PAUSED" && (
                <Button onClick={() => void act("resume", "Broadcast resumed")} disabled={busy}>
                  <Play aria-hidden /> Resume
                </Button>
              )}
              {sending && (
                <Button variant="outline" onClick={() => void act("pause", "Paused: no new messages go out")} disabled={busy}>
                  <Pause aria-hidden /> Pause
                </Button>
              )}
              {(b.status === "DRAFT" || sending || b.status === "PAUSED") && (
                <Button variant="ghost" onClick={() => void act("cancel", "Broadcast canceled")} disabled={busy}>
                  <X aria-hidden /> Cancel
                </Button>
              )}
            </div>
          )}
        </div>

        {b.status === "PAUSED" && b.pauseReason && (
          <Alert variant="destructive">
            <TriangleAlert aria-hidden />
            <AlertTitle>Broadcast paused</AlertTitle>
            <AlertDescription>{b.pauseReason} Fix this, then resume.</AlertDescription>
          </Alert>
        )}

        <div className="flex items-center gap-2">
          <Progress value={b.total ? (handled(b) / b.total) * 100 : 0} aria-label="Progress" />
          <span className="text-sm text-muted-foreground tabular-nums">
            {handled(b)}/{b.total}
          </span>
        </div>

        <section aria-label="Broadcast counts" className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <StatTile label="Waiting" icon={Clock} value={c.QUEUED + c.SENDING} />
          <StatTile label="Sent" icon={Send} value={c.SENT} />
          <StatTile label="Delivered" icon={CheckCheck} value={c.DELIVERED} />
          <StatTile label="Read" icon={Eye} value={c.READ} />
          <StatTile label="Replied" icon={MessageSquareReply} value={c.REPLIED} />
          <StatTile label="Failed" icon={TriangleAlert} value={c.FAILED} />
          <StatTile label="Skipped" icon={CircleSlash} value={c.SKIPPED} />
        </section>

        <Card className="gap-0 py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Sent</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {b.recipients.slice(0, SHOWN).map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs">{r.phone}</TableCell>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-2">
                      <Dot tone={ROW[r.status].tone}>{r.skipReason ? SKIP_LABEL[r.skipReason] : ROW[r.status].label}</Dot>
                      {r.error && <span className="text-xs text-destructive">{r.error}</span>}
                    </span>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{r.sentAt ? new Date(r.sentAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
        {b.recipients.length > SHOWN && <p className="text-xs text-muted-foreground">Showing the first {SHOWN} of {b.recipients.length.toLocaleString()} numbers.</p>}
      </div>
    </Skullet>
  );
}
