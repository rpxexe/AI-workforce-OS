"use client";

// WhatsApp insights: how many messages left us, got delivered, read and answered, what failed and why, by template.
// Used on the Analytics tab (whole workspace) and on the employee's WhatsApp card (one employee).
import { MAX_INSIGHT_DAYS, type WhatsAppInsights as Insights } from "@workforce/shared";
import { useState } from "react";
import { CheckCheck, MessageCircleReply, Send, TriangleAlert } from "lucide-react";
import { EmptyState, ErrorState, LoadingState, StatTile } from "@/components/states";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApiQuery } from "@/lib/api";

const DAY_MS = 86_400_000;
const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const date = (t: number) => new Date(t).toISOString().slice(0, 10);

export function WhatsAppInsights({ workspaceId, employeeId, days = 30 }: { workspaceId: string; employeeId?: string; days?: number }) {
  const [now] = useState(() => Date.now()); // read once: the range must not change on every render
  const query = new URLSearchParams({ from: date(now - Math.min(days, MAX_INSIGHT_DAYS - 1) * DAY_MS), to: date(now + DAY_MS) });
  if (employeeId) query.set("employeeId", employeeId);
  const { data, error, reload } = useApiQuery<Insights>(`/workspaces/${workspaceId}/whatsapp/insights?${query}`, { keepPrevious: true });
  if (error && !data) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <LoadingState rows={3} />;
  if (data.sent === 0 && data.failed === 0)
    return <EmptyState icon={Send} title="No WhatsApp messages in this period" description="Delivery, read and reply rates appear here once messages are sent." />;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile icon={Send} label="Sent" value={data.sent} hint={`${data.delivered} delivered (${pct(data.rates.delivered)})`} />
        <StatTile icon={CheckCheck} label="Read" value={pct(data.rates.read)} hint={`${data.read} of ${data.sent} sent`} />
        <StatTile icon={MessageCircleReply} label="Replied" value={pct(data.rates.replied)} hint={`${data.replied} answered within 24 hours`} />
        <StatTile icon={TriangleAlert} label="Failed" value={data.failed} hint={data.topErrors[0] ? `Most often: ${data.topErrors[0].error}` : undefined} />
      </div>
      {data.byTemplate.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>By template</CardTitle>
            <CardDescription>Template sends only; free-form replies are in the totals above.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Template</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Delivered</TableHead>
                  <TableHead className="text-right">Read</TableHead>
                  <TableHead className="text-right">Replied</TableHead>
                  <TableHead className="text-right">Failed</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.byTemplate.map((t) => (
                  <TableRow key={t.template}>
                    <TableCell className="font-medium">{t.template}</TableCell>
                    <TableCell className="text-right tabular-nums">{t.sent}</TableCell>
                    <TableCell className="text-right tabular-nums">{t.delivered}</TableCell>
                    <TableCell className="text-right tabular-nums">{t.read}</TableCell>
                    <TableCell className="text-right tabular-nums">{t.replied}</TableCell>
                    <TableCell className="text-right tabular-nums">{t.failed}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
