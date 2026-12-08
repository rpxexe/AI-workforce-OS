"use client";

// Demos booked on the public /demo page, newest slot first. The team also gets each one by email (DEMO_NOTIFY_EMAIL).
import { DEMO_SLOT_MINUTES, type DemoRequest } from "@workforce/shared";
import { CalendarCheck2, ExternalLink } from "lucide-react";
import Link from "next/link";
import { EmptyState, ErrorState, LoadingState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApiQuery } from "@/lib/api";

const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function DemoRequestsPage() {
  const { data, error, loading, reload } = useApiQuery<DemoRequest[]>("/platform/demo-requests");
  const now = Date.now();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Demo requests" description={`Booked on the public demo page, ${DEMO_SLOT_MINUTES} minutes each. Times are in your time zone.`}>
        <Button variant="outline" asChild>
          <Link href="/demo" target="_blank">
            Demo page <ExternalLink />
          </Link>
        </Button>
      </PageHeader>
      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : !data && loading ? (
        <LoadingState rows={5} />
      ) : !data?.length ? (
        <EmptyState icon={CalendarCheck2} title="No demos booked yet" description="Bookings from the Book a demo page show up here." />
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Team</TableHead>
                <TableHead>Wants to see</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      {when(r.startsAt)}
                      {new Date(r.startsAt).getTime() > now && <Badge variant="secondary">Upcoming</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground">Their zone: {r.timezone}</div>
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">{r.name}</div>
                    <a href={`mailto:${r.email}`} className="text-xs text-muted-foreground underline-offset-4 hover:underline">
                      {r.email}
                    </a>
                    {r.phone && <div className="text-xs text-muted-foreground">{r.phone}</div>}
                  </TableCell>
                  <TableCell>{r.company}</TableCell>
                  <TableCell>{r.teamSize}</TableCell>
                  <TableCell className="max-w-xs text-sm whitespace-pre-line text-muted-foreground">{r.useCase ?? "–"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
