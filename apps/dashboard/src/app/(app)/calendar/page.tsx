"use client";

import type { CalendarEventInfo, ExternalCalendarStatus, GoogleCalendarStatus } from "@workforce/shared";
import { addMonths, format, isSameDay, isSameMonth, startOfDay, startOfMonth } from "date-fns";
import { Bot, CalendarCheck, CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Mail, MessagesSquare, PhoneCall, User, Video } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { ErrorState, PageHeader, StatTile } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BookedDayButton } from "@/components/calendar/booked-day";
import { ExternalCalendarCard } from "@/components/calendar/external-calendar";
import { GoogleCalendarCard } from "@/components/calendar/google-calendar";
import { Calendar } from "@/components/ui/calendar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useApiQuery } from "@/lib/api";
import { cn } from "@/lib/utils";
import { withWorkspace } from "@/lib/workspace";

const time = (iso: string) => format(new Date(iso), "HH:mm");
const minutes = (e: CalendarEventInfo) => Math.round((new Date(e.endsAt).getTime() - new Date(e.startsAt).getTime()) / 60_000);

// Stands in for the real data so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: CalendarEventInfo[] = Array.from({ length: 2 }, (_, i) => {
  const start = new Date();
  start.setHours(10 + i, 0, 0, 0);
  return {
    id: `sample-${i}`,
    title: "Product demo",
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 30 * 60_000).toISOString(),
    timezone: "Asia/Kolkata",
    attendeeName: "Priya Sharma",
    attendeeEmail: "priya.sharma@example.com",
    employee: { name: "Aarav" },
  } as CalendarEventInfo;
});

/** Meetings the AI employees booked with the calendar tool: a month grid and the chosen day's agenda. */
export default withWorkspace(function CalendarPage({ workspace }) {
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const from = month.toISOString();
  const to = addMonths(month, 1).toISOString();
  // No keepPrevious: a month not loaded yet has no data, so Skullet shows the skeleton instead of last month's meetings.
  const { data, error, reload } = useApiQuery<{ data: CalendarEventInfo[] }>(
    `/workspaces/${workspace.id}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  );
  // Each card needs the other's status to know whether it may connect: fetched once here, both cards update together.
  const google = useApiQuery<GoogleCalendarStatus>(`/workspaces/${workspace.id}/calendar/google`);
  const external = useApiQuery<ExternalCalendarStatus>(`/workspaces/${workspace.id}/calendar/external`);
  const onCalendarChange = () => {
    reload();
    google.reload();
    external.reload();
  };
  const today = new Date();
  const go = (m: Date) => {
    setMonth(startOfMonth(m));
    setDay(isSameMonth(m, today) ? startOfDay(today) : startOfMonth(m));
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Calendar" description="Meetings your AI employees booked with customers. Times are in your time zone.">
        <Button variant="outline" size="icon" aria-label="Previous month" onClick={() => go(addMonths(month, -1))}>
          <ChevronLeft aria-hidden />
        </Button>
        <span className="min-w-32 text-center text-sm font-medium tabular-nums">{format(month, "MMMM yyyy")}</span>
        <Button variant="outline" size="icon" aria-label="Next month" onClick={() => go(addMonths(month, 1))}>
          <ChevronRight aria-hidden />
        </Button>
        <Button variant="outline" onClick={() => go(today)} disabled={isSameMonth(month, today) && isSameDay(day, today)}>
          Today
        </Button>
      </PageHeader>

      <GoogleCalendarCard workspaceId={workspace.id} status={google} otherConnected={Boolean(external.data?.connection)} onChange={onCalendarChange} />
      <ExternalCalendarCard workspaceId={workspace.id} status={external} otherConnected={Boolean(google.data?.connection)} onChange={onCalendarChange} />

      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data?.data} sample={SAMPLE} id="calendar-month" label="Loading meetings">
          {(all) => <Month all={all} month={month} day={day} setDay={setDay} go={go} />}
        </Skullet>
      )}
    </div>
  );
});

type MonthProps = { all: CalendarEventInfo[]; month: Date; day: Date; setDay: (d: Date) => void; go: (m: Date) => void };

/** Stat tiles, month grid and the chosen day's agenda, drawn from one month of meetings. */
function Month({ all, month, day, setDay, go }: MonthProps) {
  const events = all.filter((e) => !e.canceledAt);
  const countOn = (d: Date) => events.filter((e) => isSameDay(new Date(e.startsAt), d)).length;
  const today = new Date();
  const agenda = all.filter((e) => isSameDay(new Date(e.startsAt), day));
  const upcoming = events.filter((e) => new Date(e.endsAt) > today).length;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label="This month" value={events.length} hint="Meetings booked" icon={CalendarDays} />
        <StatTile label="Still to come" value={upcoming} hint="This month, from now on" icon={CalendarClock} />
        <StatTile label="Today" value={countOn(today)} hint={format(today, "EEEE d MMMM")} icon={CalendarCheck} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <Card className="py-2">
          <CardContent className="px-2">
            <Calendar
              mode="single"
              required
              month={month}
              onMonthChange={go}
              selected={day}
              onSelect={setDay}
              hideNavigation
              className="w-full [--cell-size:--spacing(12)] sm:[--cell-size:--spacing(16)]"
              classNames={{ months: "w-full", month: "w-full gap-2", month_caption: "hidden", month_grid: "w-full" }}
              components={{
                DayButton: (props) => <BookedDayButton {...props} count={countOn(props.day.date)} />,
              }}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{format(day, "EEEE d MMMM")}</CardTitle>
            <CardDescription>
              {agenda.length === 0 ? "Nothing booked" : `${agenda.length} ${agenda.length === 1 ? "meeting" : "meetings"}`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {agenda.length === 0 ? (
              <Empty className="border border-dashed py-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CalendarDays aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>No meetings this day</EmptyTitle>
                  <EmptyDescription>When an employee books a meeting in a chat or call, it shows here.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ItemGroup className="gap-3">
                {agenda.map((e) => (
                  <Meeting key={e.id} e={e} past={new Date(e.endsAt) < today} />
                ))}
              </ItemGroup>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Meeting({ e, past }: { e: CalendarEventInfo; past: boolean }) {
  const who = e.attendeeName ?? e.customer?.name;
  return (
    <Item variant="outline" className={cn("items-start border-l-4 border-l-primary", (past || e.canceledAt) && "border-l-muted-foreground/40 opacity-70", e.canceledAt && "text-muted-foreground")}>
      <ItemMedia className="flex-col items-start gap-0 font-mono text-sm tabular-nums">
        <span className="font-medium">{time(e.startsAt)}</span>
        <span className="text-xs text-muted-foreground">{time(e.endsAt)}</span>
      </ItemMedia>
      <ItemContent className="min-w-0 gap-1.5">
        <ItemTitle className="flex-wrap">
          <span className={cn(e.canceledAt && "line-through")}>{e.title}</span>
          {e.callbackPhone && <PhoneCall className="size-3.5 text-muted-foreground" aria-label="Callback" />}
          {e.callbackStatus === "failed" && (
            <Badge variant="destructive" className="font-normal">
              Callback failed
            </Badge>
          )}
          {e.canceledAt && (
            <Badge variant="secondary" className="font-normal">
              Canceled
            </Badge>
          )}
          <Badge variant="outline" className="font-normal">
            {minutes(e)} min
          </Badge>
          {past && (
            <Badge variant="secondary" className="font-normal">
              Done
            </Badge>
          )}
        </ItemTitle>
        <ItemDescription className="flex flex-col gap-1">
          {who && (
            <span className="flex items-center gap-1.5">
              <User className="size-3.5" aria-hidden />
              {who}
            </span>
          )}
          {e.attendeeEmail && (
            <span className="flex items-center gap-1.5 break-all">
              <Mail className="size-3.5" aria-hidden />
              {e.attendeeEmail}
            </span>
          )}
          {e.meetingUrl && !e.canceledAt && (
            <a href={e.meetingUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-primary underline-offset-4 hover:underline">
              <Video className="size-3.5" aria-hidden />
              Google Meet
            </a>
          )}
          <span className="flex items-center gap-1.5">
            <Bot className="size-3.5" aria-hidden />
            Booked by {e.employee.name} · {e.timezone}
          </span>
        </ItemDescription>
        {e.notes && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{e.notes}</p>}
      </ItemContent>
      {e.conversationId && (
        <ItemActions>
          <Button variant="ghost" size="icon-sm" asChild aria-label="Open the conversation">
            <Link href={`/conversations/${e.conversationId}`}>
              <MessagesSquare aria-hidden />
            </Link>
          </Button>
        </ItemActions>
      )}
    </Item>
  );
}
