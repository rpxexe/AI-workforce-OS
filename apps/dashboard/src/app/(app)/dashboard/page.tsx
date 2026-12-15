"use client";

import type { CalendarEventInfo, DashboardSummary, EmployeeStatus, EmployeeSummary, LimitUsage } from "@workforce/shared";
import { ATTENTION_DEFAULTS, DASHBOARD_DAYS, DASHBOARD_PERIODS, LIMIT_LABELS } from "@workforce/shared";
import {
  ArrowRight,
  Bot,
  CalendarClock,
  CircleCheck,
  CirclePause,
  FilePen,
  Gauge as GaugeIcon,
  Headset,
  Inbox,
  MessagesSquare,
  Percent,
  Plus,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  UserCheck,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { createContext, useContext, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { AttentionThresholds } from "@/components/attention-thresholds";
import { BookedDayButton } from "@/components/calendar/booked-day";
import { EmployeeAvatar, StatusBadge, formatDate } from "@/components/employees/meta";
import { EmptyState, ErrorState, PageHeader, StatTile } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar, CalendarDayButton } from "@/components/ui/calendar";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Popover, PopoverAnchor, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useApiQuery } from "@/lib/api";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";

// The dashboard answers "what needs me now?" with numbers and actions; the charts live on Analytics, Quality,
// Reports and Billing, and every number here links to its page.

/** "the last 7 days" / "the 7 days before", for hints that follow the chosen period. */
const span = (days: number) => `${days} days`;
const n = (v: number) => v.toLocaleString("en-US");
const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shareOf = (l: LimitUsage) => (l.limit > 0 ? Math.min(1, l.used / l.limit) : 1);
/** Handoff-rate change against the period before, in percentage points; null when either period has no rate. */
const ratePoints = (h: Pick<DashboardSummary, "handoffRate" | "previousHandoffRate">) => (h.handoffRate === null || h.previousHandoffRate === null ? null : Math.round((h.handoffRate - h.previousHandoffRate) * 100));

// Stands in for the real list so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE_EMPLOYEES: EmployeeSummary[] = Array.from({ length: 5 }, (_, i) => ({
  id: `sample-${i}`,
  tags: [],
  name: "Sample employee",
  role: "Customer support agent",
  description: "",
  avatar: "bot",
  language: "en",
  status: "ACTIVE",
  latestVersion: 1,
  publishedVersion: 1,
  updatedAt: "2026-01-01T00:00:00.000Z",
}));

// Stands in for the real summary so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: DashboardSummary = {
  days: DASHBOARD_DAYS,
  conversations: 120,
  handoffs: 18,
  handoffRate: 0.15,
  previousHandoffRate: 0.18,
  open: { queue: 2, assigned: 1, humanActive: 3 },
  setup: { knowledgeSources: 1, testChats: 1, channels: 1 },
  quality: { evaluations: 40, averageScore: 84, passRate: 0.86, failures: 6, topFailure: "Answer is grounded in knowledge" },
  employees: { counts: { ACTIVE: 4, PAUSED: 1, DRAFT: 1, ARCHIVED: 0 }, list: SAMPLE_EMPLOYEES },
  attention: ATTENTION_DEFAULTS,
  billing: { planName: "Starter", periodEnd: "2026-02-01T00:00:00.000Z", workspaceUsd: 12.4, organizationUsd: 18.4, limits: [] },
};

/** A link to the page with the full story, for a card's header. */
function More({ href, children }: { href: string; children: string }) {
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link href={href}>
        {children}
        <ArrowRight aria-hidden />
      </Link>
    </Button>
  );
}

/** A stat tile that opens the page behind its number. */
function TileLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="rounded-xl outline-none transition-opacity hover:opacity-80 focus-visible:ring-[3px] focus-visible:ring-ring/50">
      {children}
    </Link>
  );
}

export default withWorkspace(function DashboardPage({ workspace }) {
  const isAdmin = useIsAdmin();
  // One request for the whole page: counts done in SQL, not the full analytics, quality and billing reports.
  const [days, setDays] = useState<number>(DASHBOARD_DAYS);
  const { data, error, reload, loading } = useApiQuery<DashboardSummary>(`/workspaces/${workspace.id}/dashboard?days=${days}`, { keepPrevious: true });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Dashboard" description={`Your AI workforce in the ${workspace.name} workspace. Numbers cover the last ${span(days)}.`}>
        {loading && data !== undefined && <Spinner className="text-muted-foreground" aria-label="Loading the new period" />}
        <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
          <SelectTrigger aria-label="Period" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DASHBOARD_PERIODS.map((d) => (
              <SelectItem key={d} value={String(d)}>
                Last {d} days
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {isAdmin && (
          <Button asChild>
            <Link href="/employees/new">
              <Plus aria-hidden />
              New employee
            </Link>
          </Button>
        )}
      </PageHeader>

      {error && !data ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="dashboard" label="Loading dashboard">
          {(data) => (
            <div className="flex flex-col gap-6">
              <Headline data={data} />
              <div className="grid gap-4 lg:grid-cols-3">
                <div className="lg:col-span-2">
                  <Attention data={data} isAdmin={isAdmin} workspaceId={workspace.id} onSaved={reload} />
                </div>
                {/* The skeleton draws with SAMPLE data: no bubble until the real dashboard is in. */}
                <MeetingsCalendar workspaceId={workspace.id} ready={data !== SAMPLE} />
              </div>
              <div className="grid gap-4 lg:grid-cols-3">
                <div className="lg:col-span-2">
                  <Recent employees={data.employees.list} isAdmin={isAdmin} />
                </div>
                <BillingCard data={data.billing} />
              </div>
              <Workforce employees={data.employees} />
            </div>
          )}
        </Skullet>
      )}
    </div>
  );
});

/** Four numbers for the period, each opening the page with its chart. */
function Headline({ data: h }: { data: DashboardSummary }) {
  const points = ratePoints(h);
  const { queue, assigned, humanActive } = h.open;
  const quality = h.quality;
  const score = quality.averageScore;
  return (
    <section aria-label="This period" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <TileLink href="/analytics">
        <StatTile label="Conversations" icon={MessagesSquare} value={n(h.conversations)} hint={`${n(h.handoffs)} handed to people`} />
      </TileLink>
      <TileLink href="/analytics">
        <StatTile
          label="Handoff rate" icon={Percent}
          badge={
            points !== null && points !== 0 ? (
              // Fewer handoffs is the good direction.
              <Badge variant="outline" className={points < 0 ? "text-success" : "text-warning"}>
                {points < 0 ? <TrendingDown aria-hidden /> : <TrendingUp aria-hidden />}
                {points > 0 ? "+" : "−"}
                {Math.abs(points)} pts
              </Badge>
            ) : undefined
          }
          value={h.handoffRate === null ? "—" : `${Math.round(h.handoffRate * 100)}%`}
          hint={points === null ? "No earlier period to compare" : points === 0 ? `Same as the ${span(h.days)} before` : `${Math.abs(points)} ${Math.abs(points) === 1 ? "pt" : "pts"} ${points < 0 ? "lower" : "higher"} than the ${span(h.days)} before`}
        />
      </TileLink>
      <TileLink href="/quality">
        <StatTile
          label="Quality score" icon={GaugeIcon}
          value={score === null ? "—" : String(score)}
          hint={quality.evaluations === 0 ? `Nothing graded in the last ${span(h.days)}` : `${Math.round((quality.passRate ?? 0) * 100)}% passing · ${n(quality.evaluations)} graded`}
        />
      </TileLink>
      <TileLink href="/conversations">
        <StatTile label="With people now" icon={Headset} value={n(queue + assigned + humanActive)} hint={`${n(queue)} waiting · ${n(assigned)} assigned · ${n(humanActive)} answering`} />
      </TileLink>
    </section>
  );
}

type Tone = "danger" | "warning" | "info";
type Task = { key: string; tone: Tone; icon: LucideIcon; title: string; description: string; href: string; action: string };
const TONE: Record<Tone, string> = { danger: "text-destructive", warning: "text-warning", info: "text-info" };
const RANK: Record<Tone, number> = { danger: 0, warning: 1, info: 2 };

/** What someone should look at now, most urgent first, worked out from the numbers the other pages chart. */
function Attention({ data: h, isAdmin, workspaceId, onSaved }: { data: DashboardSummary; isAdmin: boolean; workspaceId: string; onSaved: () => void }) {
  const limits = h.attention;
  const { quality, billing } = h;
  const employees = h.employees.list;
  const tasks: Task[] = [];
  if (h.open.queue > 0)
    tasks.push({ key: "queue", tone: "danger", icon: Inbox, title: `${n(h.open.queue)} ${h.open.queue === 1 ? "conversation is" : "conversations are"} waiting for a person`, description: "No one has picked them up yet.", href: "/conversations", action: "Open inbox" });
  if (h.open.assigned > 0)
    tasks.push({ key: "assigned", tone: "warning", icon: UserCheck, title: `${n(h.open.assigned)} assigned but not picked up`, description: "Someone has them, but has not answered yet.", href: "/conversations", action: "Open inbox" });
  const points = ratePoints(h);
  if (points !== null && points >= limits.handoffRateRise)
    tasks.push({ key: "rate", tone: "warning", icon: TrendingUp, title: `Handoff rate is up ${points} pts on the ${span(h.days)} before`, description: "See which reasons grew.", href: "/analytics", action: "Analytics" });
  if (quality.failures > 0) {
    tasks.push({
      key: "quality",
      tone: quality.averageScore !== null && quality.averageScore < limits.qualityScoreBelow ? "danger" : "warning",
      icon: ShieldAlert,
      title: `${n(quality.failures)} failed ${quality.failures === 1 ? "check" : "checks"} in the last ${span(h.days)}`,
      description: quality.topFailure ? `Failed most: ${quality.topFailure}.` : "See the conversations that failed.",
      href: "/quality",
      action: "Quality",
    });
  }
  for (const l of billing.limits) {
    const share = shareOf(l);
    if (share >= limits.limitUsedPercent / 100)
      tasks.push({ key: `limit-${l.key}`, tone: share >= 1 ? "danger" : "warning", icon: GaugeIcon, title: `${LIMIT_LABELS[l.key]}: ${Math.round(share * 100)}% of the plan used`, description: share >= 1 ? "At the limit for this period." : "Close to the limit for this period.", href: "/billing", action: "Billing" });
  }
  const paused = employees.filter((e) => e.status === "PAUSED");
  if (paused.length > 0)
    tasks.push({ key: "paused", tone: "info", icon: CirclePause, title: `${paused.length} ${paused.length === 1 ? "employee is" : "employees are"} paused`, description: paused.slice(0, 3).map((e) => e.name).join(", "), href: "/employees", action: "Employees" });
  if (isAdmin)
    for (const e of employees.filter((e) => e.status !== "ARCHIVED" && e.latestVersion > (e.publishedVersion ?? 0)).slice(0, 3))
      tasks.push({ key: `draft-${e.id}`, tone: "info", icon: FilePen, title: `${e.name} has unpublished changes`, description: `Version ${e.latestVersion} is saved but not live.`, href: `/employees/${e.id}`, action: "Review" });
  tasks.sort((a, b) => RANK[a.tone] - RANK[b.tone]);

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Needs attention</CardTitle>
        {isAdmin && (
          <CardAction>
            <AttentionThresholds workspaceId={workspaceId} value={limits} onSaved={onSaved} />
          </CardAction>
        )}
        <CardDescription>Most urgent first.</CardDescription>
      </CardHeader>
      <CardContent>
        {tasks.length === 0 ? (
          <EmptyState icon={CircleCheck} title="All clear" description="Nothing is waiting for a person and every number is within range." />
        ) : (
          <ItemGroup className="gap-2">
            {tasks.map((t) => (
              <Item key={t.key} variant="outline" size="sm">
                <ItemMedia variant="icon">
                  <t.icon className={TONE[t.tone]} aria-hidden />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{t.title}</ItemTitle>
                  <ItemDescription>{t.description}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button variant="outline" size="sm" asChild>
                    <Link href={t.href}>{t.action}</Link>
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </CardContent>
    </Card>
  );
}

const STATUS_ORDER: EmployeeStatus[] = ["ACTIVE", "PAUSED", "DRAFT", "ARCHIVED"];

/** Employees per status, side by side in one row. */
function Workforce({ employees: { counts, list } }: { employees: DashboardSummary["employees"] }) {
  const live = list.filter((e) => e.publishedVersion !== null && e.status === "ACTIVE").length;
  const total = list.length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Workforce</CardTitle>
        <CardDescription>
          {n(total)} {total === 1 ? "employee" : "employees"} · {n(live)} live
        </CardDescription>
        <CardAction>
          <More href="/employees">Employees</More>
        </CardAction>
      </CardHeader>
      <CardContent>
        {total === 0 && counts.ARCHIVED === 0 ? (
          <EmptyState icon={Bot} title="No employees yet" description="Create one to give it a role, a personality and goals." />
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {STATUS_ORDER.map((status) => (
              <Item key={status} variant="outline" size="sm">
                <ItemContent>
                  <StatusBadge status={status} />
                </ItemContent>
                <ItemActions className="text-xl font-semibold tabular-nums">{n(counts[status])}</ItemActions>
              </Item>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** The employees the team worked on last. */
function Recent({ employees, isAdmin }: { employees: EmployeeSummary[]; isAdmin: boolean }) {
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Recently changed</CardTitle>
        <CardDescription>The employees your team worked on last.</CardDescription>
        <CardAction>
          <More href="/employees">All employees</More>
        </CardAction>
      </CardHeader>
      <CardContent>
        {employees.length === 0 ? (
          <EmptyState
            icon={Bot}
            title="No employees yet"
            description={isAdmin ? "Create your first AI employee to give it a role, a personality and goals." : "An organization admin has not created any AI employees in this workspace yet."}
          >
            {isAdmin && (
              <Button asChild>
                <Link href="/employees/new">
                  <Plus aria-hidden />
                  New employee
                </Link>
              </Button>
            )}
          </EmptyState>
        ) : (
          <ul className="flex flex-col divide-y">
            {employees.slice(0, 5).map((e) => (
              <li key={e.id}>
                <Link href={`/employees/${e.id}`} className="flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-muted/50">
                  <EmployeeAvatar avatar={e.avatar} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{e.name}</span>
                    <span className="truncate text-sm text-muted-foreground">{e.role}</span>
                  </span>
                  <span className="hidden text-sm text-muted-foreground sm:inline">{formatDate(e.updatedAt)}</span>
                  <StatusBadge status={e.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** This billing period: what this workspace has billed, the organization's total, and the plan limit closest to running out. */
function BillingCard({ data }: { data: DashboardSummary["billing"] }) {
  const closest = [...data.limits].sort((a, b) => shareOf(b) - shareOf(a))[0];
  const share = closest ? shareOf(closest) : 0;
  // Read once per mount: render must stay pure.
  const [now] = useState(Date.now);
  const daysLeft = Math.max(0, Math.ceil((Date.parse(data.periodEnd) - now) / 86_400_000));
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Billing period</CardTitle>
        <CardDescription>{data.planName} plan</CardDescription>
        <CardAction>
          <More href="/billing">Billing</More>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm text-muted-foreground">Billed for this workspace</span>
          <span className="text-2xl font-bold tabular-nums">{usd(data.workspaceUsd)}</span>
          <span className="text-xs text-muted-foreground">{usd(data.organizationUsd)} across the organization</span>
        </div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <CalendarClock className="size-4" aria-hidden />
          Renews {new Date(data.periodEnd).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · {daysLeft} {daysLeft === 1 ? "day" : "days"} left
        </div>
        {closest && (
          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between gap-2 text-sm">
              <span>{LIMIT_LABELS[closest.key]}</span>
              <span className="tabular-nums text-muted-foreground">{Math.round(share * 100)}% used</span>
            </div>
            <Progress
              value={share * 100}
              className={cn("h-2", share >= 1 ? "*:data-[slot=progress-indicator]:bg-destructive" : share >= 0.8 ? "*:data-[slot=progress-indicator]:bg-warning" : "")}
              aria-label={`${LIMIT_LABELS[closest.key]} used`}
            />
            <span className="text-xs text-muted-foreground">Plan limits are shared by every workspace in the organization.</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** "in 25 min", "in 3 h 10 min", "tomorrow", "in 4 days"; "now" once it has started. */
function startsIn(startsAt: Date, now: number) {
  const minutes = Math.round((startsAt.getTime() - now) / 60_000);
  if (minutes <= 0) return "now";
  if (minutes < 60) return `in ${minutes} min`;
  if (minutes < 24 * 60) return `in ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  const days = Math.round(minutes / (24 * 60));
  return days === 1 ? "tomorrow" : `in ${days} days`;
}

const dayKey = (d: Date) => d.toDateString();
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const attendee = (e: CalendarEventInfo) => e.attendeeName ?? e.customer?.name;
/** "Today", "Tomorrow", else "Mon 8 Dec": the heading of a day's meetings in the list. */
const dayLabel = (d: Date, now: number) => {
  const today = new Date(now);
  const tomorrow = new Date(now + 86_400_000);
  if (dayKey(d) === dayKey(today)) return "Today";
  if (dayKey(d) === dayKey(tomorrow)) return "Tomorrow";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
};
/** Rows the upcoming list shows before "+N more"; the card stays the height of Attention beside it. */
const UPCOMING_ROWS = 4;

type DayBubble = {
  byDay: Map<string, CalendarEventInfo[]>;
  /** The day whose bubble is open: hovered, else the one clicked (or picked on arrival). */
  bubble: string | null;
  pin: (key: string) => void;
  close: () => void;
  hover: (key: string) => void;
  leave: () => void;
};
const MeetingDays = createContext<DayBubble>({ byDay: new Map(), bubble: null, pin: () => {}, close: () => {}, hover: () => {}, leave: () => {} });

/**
 * A day of the dashboard calendar: a dot per meeting, and a bubble listing that day's meetings, shown while the day is
 * hovered (for days with meetings) and kept open when clicked. Defined here, not inline, so the days keep their identity.
 */
function MeetingDayButton(props: ComponentProps<typeof CalendarDayButton>) {
  const { byDay, bubble, pin, close, hover, leave } = useContext(MeetingDays);
  const key = dayKey(props.day.date);
  const meetings = byDay.get(key) ?? [];
  const button = (
    <BookedDayButton
      {...props}
      count={meetings.length}
      // Clicking the day already selected does not re-select it, so the bubble is pinned here too.
      onClick={(e) => {
        props.onClick?.(e);
        pin(key);
      }}
      onPointerEnter={(e) => {
        props.onPointerEnter?.(e);
        if (meetings.length > 0) hover(key);
      }}
      onPointerLeave={(e) => {
        props.onPointerLeave?.(e);
        leave();
      }}
    />
  );
  if (bubble !== key) return button;
  return (
    <Popover open onOpenChange={(open) => !open && close()}>
      <PopoverAnchor asChild>{button}</PopoverAnchor>
      {/* Opens by itself (on arrival and on hover), so it must not take the keyboard focus. */}
      <PopoverContent
        side="top"
        className="w-72 p-3"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onPointerEnter={() => hover(key)}
        onPointerLeave={leave}
      >
        <PopoverHeader className="mb-2">
          <PopoverTitle>{props.day.date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</PopoverTitle>
          <PopoverDescription>{meetings.length === 0 ? "No meetings booked" : `${meetings.length} ${meetings.length === 1 ? "meeting" : "meetings"}`}</PopoverDescription>
        </PopoverHeader>
        {meetings.length > 0 && (
          // A busy day scrolls inside the bubble instead of growing past the screen.
          <ul className="flex max-h-60 flex-col gap-2 overflow-y-auto">
            {meetings.map((e) => (
              <li key={e.id}>
                <Link
                  href={e.conversationId ? `/conversations/${e.conversationId}` : "/calendar"}
                  className="flex gap-3 rounded-md border-l-2 border-primary bg-muted/50 px-2.5 py-1.5 transition-colors hover:bg-muted"
                >
                  <span className="font-mono text-xs leading-5 tabular-nums">{clock(e.startsAt)}</span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">{e.title}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {attendee(e) ? `${attendee(e)} · ` : ""}
                      {e.employee.name}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The calendar beside Attention: this month with a dot on each booked day. On arrival a bubble opens on the next day
 * with meetings; hovering a booked day previews its bubble and clicking keeps it. Below, the next meetings by day.
 */
function MeetingsCalendar({ workspaceId, ready }: { workspaceId: string; ready: boolean }) {
  const [range] = useState(() => {
    const from = new Date();
    from.setDate(1);
    from.setHours(0, 0, 0, 0);
    return { from, to: new Date(from.getTime() + 62 * 86_400_000) };
  });
  const now = useNow(30_000);
  const { data, error, reload } = useApiQuery<{ data: CalendarEventInfo[] }>(
    `/workspaces/${workspaceId}/calendar?from=${encodeURIComponent(range.from.toISOString())}&to=${encodeURIComponent(range.to.toISOString())}`,
  );
  const all = data?.data ?? [];
  const byDay = new Map<string, CalendarEventInfo[]>();
  for (const e of all.filter((x) => !x.canceledAt)) byDay.set(dayKey(new Date(e.startsAt)), [...(byDay.get(dayKey(new Date(e.startsAt))) ?? []), e]);
  const upcoming = all.filter((e) => !e.canceledAt && new Date(e.endsAt).getTime() > now);
  const first = upcoming[0];

  // Until the visitor picks a day: the next day with a meeting, else today. Its bubble opens once the data is in.
  const [picked, setPicked] = useState<Date | null>(null);
  const [month, setMonth] = useState<Date | null>(null);
  const [pinned, setPinned] = useState<string | null | undefined>(undefined);
  const [hovered, setHovered] = useState<string | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const selected = picked ?? (first ? new Date(first.startsAt) : new Date(now));
  const pinnedDay = pinned === undefined ? (ready && first ? dayKey(selected) : null) : pinned;
  const bubbles: DayBubble = {
    byDay,
    bubble: hovered ?? pinnedDay,
    pin: (key) => {
      setHovered(null);
      setPinned(key);
    },
    close: () => {
      setHovered(null);
      setPinned(null);
    },
    hover: (key) => {
      clearTimeout(leaveTimer.current);
      setHovered(key);
    },
    // A short grace period, so the pointer can travel from the day into its bubble.
    leave: () => {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = setTimeout(() => setHovered(null), 150);
    },
  };
  const todayCount = byDay.get(dayKey(new Date(now)))?.length ?? 0;


  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Calendar
          {todayCount > 0 && <Badge>{todayCount} today</Badge>}
        </CardTitle>
        <CardDescription>{data ? `${n(upcoming.length)} upcoming ${upcoming.length === 1 ? "meeting" : "meetings"}` : "Meetings your employees booked"}</CardDescription>
        <CardAction>
          <More href="/calendar">Open</More>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <MeetingDays.Provider value={bubbles}>
          <Calendar
            mode="single"
            required
            selected={selected}
            onSelect={setPicked}
            month={month ?? selected}
            onMonthChange={setMonth}
            // Fills the card: the days share its width instead of keeping the calendar's natural size.
            className="w-full rounded-lg border p-3 [--cell-size:--spacing(9)]"
            classNames={{ root: "w-full" }}
            components={{ DayButton: MeetingDayButton }}
          />
        </MeetingDays.Provider>

        {error ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : (
          <Skullet data={data?.data} sample={SAMPLE_MEETINGS} id="dashboard-meetings" label="Loading meetings">
            {(events) => <UpcomingList all={events} now={now} />}
          </Skullet>
        )}
      </CardContent>
    </Card>
  );
}

/** Stands in for the meetings so Skullet can draw the list's skeleton like the rest of the dashboard; never shown as data. */
const SAMPLE_MEETINGS: CalendarEventInfo[] = Array.from({ length: 3 }, (_, i) => ({
  id: `sample-${i}`,
  title: "Site visit with a customer",
  startsAt: new Date(Date.UTC(2100, 0, 1 + i, 10)).toISOString(),
  endsAt: new Date(Date.UTC(2100, 0, 1 + i, 10, 30)).toISOString(),
  timezone: "UTC",
  attendeeName: "Priya Sharma",
  attendeeEmail: null,
  notes: null,
  employee: { id: "sample", name: "Assistant" },
  customer: null,
  conversationId: null,
  canceledAt: null,
  callbackPhone: null,
  callbackStatus: null,
  meetingUrl: null,
}));

/** The next meetings under a heading per day, the first highlighted; the rest are one link away. */
function UpcomingList({ all, now }: { all: CalendarEventInfo[]; now: number }) {
  const upcoming = all.filter((e) => !e.canceledAt && new Date(e.endsAt).getTime() > now);
  const first = upcoming[0];
  // The next meetings, under a heading per day; the rest are one link away.
  const shown = upcoming.slice(0, UPCOMING_ROWS);
  const groups: [string, CalendarEventInfo[]][] = [];
  for (const e of shown) {
    const label = dayLabel(new Date(e.startsAt), now);
    const last = groups.at(-1);
    if (last?.[0] === label) last[1].push(e);
    else groups.push([label, [e]]);
  }
  const more = upcoming.length - shown.length;
  if (!first)
    return (
      <p className="text-center text-sm text-muted-foreground">No meetings booked yet. They show here when an employee books one.</p>
    );
  return (
          <div className="flex flex-col gap-3">
            {groups.map(([label, meetings]) => (
              <div key={label} className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">{label}</span>
                {meetings.map((e) => {
                  const start = new Date(e.startsAt);
                  const next = e === first;
                  const soon = next && start.getTime() - now < 60 * 60_000;
                  return (
                    <Link
                      key={e.id}
                      href={e.conversationId ? `/conversations/${e.conversationId}` : "/calendar"}
                      className={cn(
                        "flex h-9 items-center gap-2.5 rounded-md border-l-2 px-2.5 text-sm transition-colors hover:bg-muted",
                        next ? "border-primary bg-primary/5" : "border-border",
                      )}
                    >
                      <span className="w-11 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{clock(e.startsAt)}</span>
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{e.title}</span>
                        {attendee(e) && <span className="text-muted-foreground"> · {attendee(e)}</span>}
                      </span>
                      <span className={cn("flex shrink-0 items-center gap-1.5 text-xs", next ? "font-medium text-primary" : "text-muted-foreground")}>
                        {soon && (
                          <span className="relative flex size-2" aria-hidden>
                            <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:hidden" />
                            <span className="relative inline-flex size-2 rounded-full bg-primary" />
                          </span>
                        )}
                        {startsIn(start, now)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            ))}
            {more > 0 && (
              <Button variant="ghost" size="sm" asChild className="self-start">
                <Link href="/calendar">
                  +{n(more)} more {more === 1 ? "meeting" : "meetings"}
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            )}
          </div>
  );
}
