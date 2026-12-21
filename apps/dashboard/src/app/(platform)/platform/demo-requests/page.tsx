"use client";

// Demos booked on the public /demo page, newest slot first. The team also gets each one by email (DEMO_NOTIFY_EMAIL); with Google Calendar connected each has a Meet link.
import { DEMO_SLOT_MINUTES, type DemoRequest } from "@workforce/shared";
import { CalendarCheck2, ExternalLink, Video } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { EmptyState, ErrorState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApiQuery } from "@/lib/api";

const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE: DemoRequest[] = Array.from({ length: 5 }, (_, i) => ({
  id: `sample-${i}`,
  name: "Sample person",
  email: "person@example.com",
  company: "Sample company",
  phone: null,
  teamSize: "11-50",
  useCase: "Answering customer calls",
  startsAt: "2026-01-01T00:00:00.000Z",
  timezone: "Asia/Kolkata",
  meetingUrl: "https://example.com",
  calendarUrl: null,
  createdAt: "2026-01-01T00:00:00.000Z",
}));

export default function DemoRequestsPage() {
  const { data, error, reload } = useApiQuery<DemoRequest[]>("/platform/demo-requests");
  const [now] = useState(() => Date.now()); // fixed per visit, so "Upcoming" does not flicker between renders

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
      ) : data?.length === 0 ? (
        <EmptyState icon={CalendarCheck2} title="No demos booked yet" description="Bookings from the Book a demo page show up here." />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="platform-demo-requests" label="Loading demo requests">
          {(requests) => (
            <Card className="py-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Company</TableHead>
                    <TableHead>Team</TableHead>
                    <TableHead>Wants to see</TableHead>
                    <TableHead>Meeting</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {requests.map((r) => (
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
                      <TableCell>
                        {r.meetingUrl ? (
                          <div className="flex flex-col gap-1">
                            <Button variant="outline" size="sm" asChild>
                              <a href={r.meetingUrl} target="_blank" rel="noreferrer">
                                <Video /> Google Meet
                              </a>
                            </Button>
                            {r.calendarUrl && (
                              <a href={r.calendarUrl} target="_blank" rel="noreferrer" className="text-xs text-muted-foreground underline-offset-4 hover:underline">
                                In Google Calendar
                              </a>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">No link</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
        </Skullet>
      )}
    </div>
  );
}
