"use client";

import type { BroadcastStatus, BroadcastSummary } from "@workforce/shared";
import { Megaphone, Plus } from "lucide-react";
import { useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { Dot } from "@/components/calls/call-lists";
import { useUrlParam } from "@/components/calls/call-view";
import { RelativeTime } from "@/components/customers/meta";
import { EmptyState, ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApiQuery } from "@/lib/api";
import type { Tone } from "@/lib/status-badge";
import { useIsAdmin } from "@/lib/workspace";
import { BroadcastDetailView } from "./broadcast-detail";
import { NewBroadcast } from "./new-broadcast";

export const BROADCAST_TONE: Record<BroadcastStatus, Tone> = { DRAFT: "muted", SENDING: "success", PAUSED: "warning", DONE: "muted", CANCELED: "muted" };
export const BROADCAST_LABEL: Record<BroadcastStatus, string> = { DRAFT: "Draft", SENDING: "Sending", PAUSED: "Paused", DONE: "Done", CANCELED: "Canceled" };
/** Messages that have left the queue (sent, failed or skipped), out of all. */
export const handled = (b: BroadcastSummary) => b.total - b.counts.QUEUED - b.counts.SENDING;

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
export const SAMPLE_BROADCASTS: BroadcastSummary[] = Array.from({ length: 5 }, (_, i) => ({
  id: `sample-${i}`,
  name: "Sample broadcast",
  employeeId: "sample",
  employeeName: "Sample employee",
  template: { name: "sample_template", language: "en", category: "utility" },
  mapping: [],
  status: "DONE",
  pauseReason: null,
  estimatedCostUsd: 1.2,
  dailyLimit: 1000,
  counts: { QUEUED: 0, SENDING: 0, SENT: 10, DELIVERED: 20, READ: 15, REPLIED: 5, FAILED: 0, SKIPPED: 0 },
  total: 50,
  createdAt: "2026-01-01T00:00:00.000Z",
  startedAt: null,
  finishedAt: null,
}));

/** The Broadcasts tab: the broadcasts, or one when `?broadcast=` is set. */
export function BroadcastList({ workspaceId }: { workspaceId: string }) {
  const [id, setId] = useUrlParam("broadcast");
  const [creating, setCreating] = useState(false);
  const isAdmin = useIsAdmin();
  const list = useApiQuery<BroadcastSummary[]>(id ? null : `/workspaces/${workspaceId}/broadcasts`);

  if (id) return <BroadcastDetailView workspaceId={workspaceId} id={id} onBack={() => setId(null)} />;

  const add = isAdmin && (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden /> New broadcast
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      {list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : list.data?.length === 0 ? (
        <EmptyState icon={Megaphone} title="No broadcasts yet" description="Send an approved WhatsApp template to a sheet of numbers, within your number's daily limit.">
          {add}
        </EmptyState>
      ) : (
        <>
          <div className="flex justify-end">{add}</div>
          <Skullet data={list.data} sample={SAMPLE_BROADCASTS} id="broadcasts-list" label="Loading broadcasts">
            {(rows) => (
              <Card className="gap-0 py-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Broadcast</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="hidden md:table-cell">Progress</TableHead>
                      <TableHead className="hidden lg:table-cell">Replied</TableHead>
                      <TableHead className="text-right">Created</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((b) => (
                      <TableRow
                        key={b.id}
                        className="cursor-pointer"
                        role="button"
                        tabIndex={0}
                        onClick={() => setId(b.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setId(b.id);
                          }
                        }}
                      >
                        <TableCell>
                          <span className="flex flex-col">
                            <span className="font-medium">{b.name}</span>
                            <span className="text-xs text-muted-foreground">
                              {b.employeeName} · {b.template.name}
                            </span>
                          </span>
                        </TableCell>
                        <TableCell>
                          <Dot tone={BROADCAST_TONE[b.status]}>{BROADCAST_LABEL[b.status]}</Dot>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <span className="flex items-center gap-2">
                            <Progress value={b.total ? (handled(b) / b.total) * 100 : 0} className="w-24" aria-label="Progress" />
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {handled(b)}/{b.total}
                            </span>
                          </span>
                        </TableCell>
                        <TableCell className="hidden tabular-nums lg:table-cell">{b.counts.REPLIED}</TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          <RelativeTime iso={b.createdAt} />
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
      <NewBroadcast
        workspaceId={workspaceId}
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(created) => {
          setCreating(false);
          setId(created);
        }}
      />
    </div>
  );
}
