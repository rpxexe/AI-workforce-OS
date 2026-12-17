"use client";

import { LANGUAGES, type EmployeeDetail, type InboxCounts, type QualityOverview } from "@workforce/shared";
import { CalendarClock, ChartColumn, CircleCheck, Clock, Gauge, GitBranch, Globe, Languages, LifeBuoy, MessagesSquare, UserRound, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatRate, formatScore } from "@/components/quality/meta";
import { EmptyState, ErrorState, StatTile } from "@/components/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { useApiQuery } from "@/lib/api";
import { cn } from "@/lib/utils";
import { hoursSummary, openConversations } from "./helpers.ts";
import { DAY_LABELS, formatDate } from "./meta";

const DAYS = 30;

/** One setting as a tile: an icon, a small label and the value. */
function Fact({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <Item variant="outline" size="sm" className="items-start">
      <ItemMedia variant="icon">
        <Icon aria-hidden />
      </ItemMedia>
      <ItemContent className="gap-0.5">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="text-sm font-medium">{children}</dd>
      </ItemContent>
    </Item>
  );
}

type Hours = EmployeeDetail["versions"][number]["workingHours"];

/** Whether the employee's working hours cover this moment, in its own time zone. */
function openNow(hours: Hours, at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: hours.timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const day = hours.days.find((d) => DAY_LABELS[d.day].startsWith(parts.weekday ?? ""));
  const time = `${parts.hour === "24" ? "00" : parts.hour}:${parts.minute}`;
  return Boolean(day?.enabled && day.start <= time && time < day.end);
}

/** The week as seven chips (working days filled), the hours grouped by day, the time zone and whether it is open now. */
function WorkingHours({ hours }: { hours: Hours }) {
  const anyDay = hours.days.some((d) => d.enabled);
  const open = anyDay && openNow(hours);
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Clock className="size-4 text-muted-foreground" aria-hidden />
          Working hours
        </span>
        {anyDay && (
          <Badge variant="outline" className={cn(open ? "border-success/50 text-success" : "text-muted-foreground")}>
            <span className={cn("size-1.5 rounded-full", open ? "bg-success" : "bg-muted-foreground/60")} aria-hidden />
            {open ? "Open now" : "Closed now"}
          </Badge>
        )}
      </div>
      <div className="grid grid-cols-7 gap-1" aria-hidden>
        {hours.days.map((d) => (
          <span
            key={d.day}
            className={cn(
              "rounded-md py-1 text-center text-xs font-medium",
              d.enabled ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
            )}
          >
            {DAY_LABELS[d.day].slice(0, 2)}
          </span>
        ))}
      </div>
      {anyDay ? (
        <ul className="flex flex-col divide-y text-sm">
          {hoursSummary(hours.days).map((l) => (
            <li key={l.days} className="flex justify-between gap-3 py-1.5">
              <span className="text-muted-foreground">{l.days}</span>
              <span className={cn("tabular-nums", l.open ? "font-medium" : "text-muted-foreground")}>{l.hours}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No working days set.</p>
      )}
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Globe className="size-3.5" aria-hidden />
        {hours.timezone.replaceAll("_", " ")}
      </span>
    </div>
  );
}

/** Whether this employee is working: conversation and quality numbers, then its key settings. */
export function EmployeeOverview({ workspaceId, employee }: { workspaceId: string; employee: EmployeeDetail }) {
  const inbox = useApiQuery<InboxCounts>(`/workspaces/${workspaceId}/inbox/counts?employeeId=${employee.id}`);
  const quality = useApiQuery<QualityOverview>(`/workspaces/${workspaceId}/quality?days=${DAYS}&employeeId=${employee.id}`);

  const latest = employee.versions[0];
  const counts = inbox.data;
  const nothingYet = counts?.all === 0 && quality.data?.evaluations === 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {inbox.error ? (
          <div className="sm:col-span-2">
            <ErrorState message={inbox.error.message} onRetry={inbox.reload} />
          </div>
        ) : (
          <>
            <StatTile label="Open conversations" icon={MessagesSquare} value={counts ? openConversations(counts) : <Skeleton className="h-8 w-16" />} />
            <StatTile label="With a human" icon={UserRound} value={counts ? (counts.human_active ?? 0) : <Skeleton className="h-8 w-16" />} />
          </>
        )}
        {quality.error ? (
          <div className="sm:col-span-2">
            <ErrorState message={quality.error.message} onRetry={quality.reload} />
          </div>
        ) : (
          <>
            <StatTile
              label="Quality score"
              icon={Gauge}
              value={quality.data ? formatScore(quality.data.averageScore) : <Skeleton className="h-8 w-16" />}
              hint={quality.data && `${quality.data.evaluations} evaluations, last ${DAYS} days`}
            />
            <StatTile label="Pass rate" icon={CircleCheck} value={quality.data ? formatRate(quality.data.passRate) : <Skeleton className="h-8 w-16" />} />
          </>
        )}
      </div>

      {nothingYet && (
        <EmptyState
          icon={ChartColumn}
          title="No conversations yet"
          description="Numbers appear here once customers start talking to this employee."
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>At a glance</CardTitle>
          <CardAction className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href="/conversations">
                <MessagesSquare aria-hidden />
                Conversations
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/quality">
                <Gauge aria-hidden />
                Quality
              </Link>
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <dl className="grid content-start gap-3 sm:grid-cols-2">
            <Fact icon={GitBranch} label="Version">
              {employee.publishedVersion === null ? (
                <span className="flex flex-wrap items-center gap-2">
                  v{latest.number}
                  <Badge variant="outline">Not published</Badge>
                </span>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  v{employee.publishedVersion} live
                  {latest.number > employee.publishedVersion ? (
                    <Badge variant="outline" className="border-warning/50 text-warning">
                      v{latest.number} draft
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-success/50 text-success">
                      Up to date
                    </Badge>
                  )}
                </span>
              )}
            </Fact>
            <Fact icon={Languages} label="Language">
              {LANGUAGES[latest.language]}
            </Fact>
            <Fact icon={LifeBuoy} label="Escalation">
              <span className="flex items-center gap-2">
                <span className={cn("size-2 rounded-full", latest.escalation.enabled ? "bg-success" : "bg-muted-foreground/50")} aria-hidden />
                {latest.escalation.enabled ? "On, hands over to people" : "Off"}
              </span>
            </Fact>
            <Fact icon={CalendarClock} label="History">
              <span className="flex flex-col">
                <span>Changed {formatDate(employee.updatedAt)}</span>
                <span className="text-xs font-normal text-muted-foreground">Created {formatDate(employee.createdAt)}</span>
              </span>
            </Fact>
          </dl>
          <WorkingHours hours={latest.workingHours} />
        </CardContent>
      </Card>
    </div>
  );
}
