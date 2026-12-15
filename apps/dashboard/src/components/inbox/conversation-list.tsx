"use client";

import {
  CONVERSATION_STATUS_LABELS,
  HANDOFF_TRIGGER_LABELS,
  type InboxCounts,
  type InboxItem,
  type InboxPage,
  type InboxView,
  type Workspace,
} from "@workforce/shared";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Inbox, Search, SearchX } from "lucide-react";
import Link from "next/link";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { toast } from "sonner";
import { CHANNEL_LABELS, initials, STATUS_DOTS, timeAgo } from "@/components/inbox/meta";
import { LoadOnView } from "@/components/load-on-view";
import { EmptyState, ErrorState } from "@/components/states";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useApi, useApiQuery } from "@/lib/api";
import { useLiveConnected, useLiveEvents } from "@/lib/live";
import { useMembers } from "@/lib/members";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

const VIEWS: { view: InboxView; label: string; empty: string }[] = [
  { view: "queue", label: "Queue", empty: "No one is waiting for a person." },
  { view: "mine", label: "Mine", empty: "Nothing is assigned to you." },
  { view: "waiting", label: "Waiting", empty: "No conversation is waiting for a person." },
  { view: "human_active", label: "Human active", empty: "No one is answering a conversation right now." },
  { view: "ai_active", label: "AI active", empty: "No conversation is with the AI." },
  { view: "reopened", label: "Reopened", empty: "No reopened conversations." },
  { view: "resolved", label: "Resolved", empty: "No resolved conversations." },
  { view: "all", label: "All", empty: "No conversations yet." },
];

// Stands in for the real data so Skullet can draw a skeleton the shape of this list; never shown as data.
const SAMPLE: InboxPage = {
  data: Array.from({ length: 6 }, (_, i) => ({
    id: `sample-${i}`,
    title: "Conversation with a customer",
    channel: "web_chat",
    status: "WAITING_FOR_HUMAN",
    assignedTo: null,
    employee: { id: "sample-employee", name: "Support assistant" },
    customer: { id: `sample-customer-${i}`, externalId: "customer@example.com", name: "Priya Sharma" },
    lastMessage: { role: "USER", content: "Hi, my order has not arrived yet and the tracking page has not changed in three days.", createdAt: "2026-01-01T00:00:00.000Z" },
    handoff: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    unread: false,
    customerOnlineUntil: null,
  })),
  nextCursor: null,
  prevCursor: null,
};

/** Backup refresh while the live stream is up (events do the work), and while it is down. */
const FALLBACK_MS = { connected: 60_000, disconnected: 5_000 };
/** Events within this time become one refresh. */
const SETTLE_MS = 300;
/** Typing in the search box searches after this pause. */
const SEARCH_DELAY_MS = 300;
/** A conversation with activity this recent, and not resolved, counts as "recent activity". */
const RECENT_MS = 5 * 60_000;
/** Conversations per request: the first page, then each page loaded by scrolling to the bottom. */
const PAGE_SIZE = 30;
/** A row's height before it is measured (two lines and padding). */
const ROW_ESTIMATE = 60;

/** The view's own order, as the server sorts it: the queue oldest first (longest wait), the rest newest first. */
const ordered = (view: InboxView, rows: InboxItem[]) => {
  const sign = view === "queue" ? 1 : -1;
  return rows.sort((a, b) => sign * (a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id)));
};

/**
 * The rows to show: the first page (refreshed by events) and the rows loaded by scrolling, once each, in the view's order.
 * A scrolled row whose place falls inside the first page but is missing from it has left the view (or moved), so it goes.
 */
function merge(view: InboxView, first: InboxPage, extra: InboxItem[]) {
  const ids = new Set(first.data.map((c) => c.id));
  const edge = first.data.at(-1);
  const inside = (c: InboxItem) =>
    !first.nextCursor || (edge && (view === "queue" ? c.updatedAt <= edge.updatedAt : c.updatedAt >= edge.updatedAt));
  return ordered(view, [...first.data, ...extra.filter((c) => !ids.has(c.id) && !inside(c))]);
}

/**
 * The inbox column: search, a view picker with counts, then every conversation of the view in its order, loaded page by
 * page as you scroll and updated live. Only the rows on screen are drawn, so the list can grow without slowing down.
 */
export function ConversationList({ workspace, activeId, className }: { workspace: Workspace; activeId: string | null; className?: string }) {
  const [view, setView] = useState<InboxView>("queue");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  // One list per view and search: rows loaded by scrolling and arrivals belong to it.
  const list = `view=${view}${q ? `&q=${encodeURIComponent(q)}` : ""}`;

  const base = `/workspaces/${workspace.id}/inbox`;
  const api = useApi();
  const connected = useLiveConnected();
  const { data, error, loading, stale, reload } = useApiQuery<InboxPage>(`${base}?${list}&limit=${PAGE_SIZE}`, { keepPrevious: true });
  // Every view's count in one request (shared with the sidebar badge), so the picker keeps its counts while a view loads.
  const counts = useApiQuery<InboxCounts>(`${base}/counts`);
  const reloadCounts = counts.reload;
  const { nameOf } = useMembers();
  // Rows loaded by scrolling, for one list; replaced in place when an event names them.
  const [more, setMore] = useState<{ list: string; rows: InboxItem[]; next: string | null }>();
  const [loadingMore, setLoadingMore] = useState(false);
  // Web chat visitors' "online until" times from presence events, newer than the rows' own.
  const [online, setOnline] = useState<Record<string, string>>({});

  const extra = more?.list === list ? more : undefined;
  const first = stale ? undefined : data;
  const rows = first ? merge(view, first, extra?.rows ?? []) : [];
  const nextCursor = !first || loading ? null : extra ? extra.next : first.nextCursor;

  // Conversations that came into this list after it first loaded: they open from zero height at the top, like the
  // landing page's inbox, until someone opens them or they are read.
  const [seen, setSeen] = useState<{ list: string; ids: Set<string>; arrived: string[] }>();
  if (first && seen?.list !== list) setSeen({ list, ids: new Set(first.data.map((c) => c.id)), arrived: [] });
  else if (first && seen && first.data.some((c) => !seen.ids.has(c.id))) {
    const fresh = first.data.filter((c) => !seen.ids.has(c.id)).map((c) => c.id);
    setSeen({ list, ids: new Set([...seen.ids, ...fresh]), arrived: [...fresh, ...seen.arrived] });
  }
  const arrived = new Set(seen?.list === list ? seen.arrived.filter((id) => id !== activeId) : []);
  const shown = rows.slice().sort((a, b) => Number(arrived.has(b.id) && b.unread) - Number(arrived.has(a.id) && a.unread));

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const forList = list;
    setLoadingMore(true);
    try {
      const page = await api<InboxPage>(`${base}?${forList}&limit=${PAGE_SIZE}&cursor=${encodeURIComponent(nextCursor)}`);
      setMore((m) => ({ list: forList, rows: [...(m?.list === forList ? m.rows : []), ...page.data], next: page.nextCursor }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load more conversations.");
    } finally {
      setLoadingMore(false);
    }
  };

  // Live updates. The first page and the counts are refetched once per burst of events; scrolled rows an event named
  // are refetched by id (and dropped when no longer in the list).
  const pending = useRef({ timer: undefined as ReturnType<typeof setTimeout> | undefined, ids: new Set<string>() });
  const latest = useRef({ list, extra, reload, reloadCounts });
  useEffect(() => {
    latest.current = { list, extra, reload, reloadCounts };
  });
  const refresh = useCallback(
    (id?: string) => {
      const p = pending.current;
      if (id) p.ids.add(id);
      clearTimeout(p.timer);
      p.timer = setTimeout(async () => {
        const { list, extra, reload, reloadCounts } = latest.current;
        reload();
        reloadCounts();
        const ids = [...p.ids].filter((i) => extra?.rows.some((r) => r.id === i));
        p.ids.clear();
        if (!extra || ids.length === 0) return;
        try {
          const fresh = await api<InboxPage>(`${base}?${list}&ids=${ids.map(encodeURIComponent).join(",")}`);
          const byId = new Map(fresh.data.map((c) => [c.id, c]));
          setMore((m) =>
            m?.list === list
              ? { ...m, rows: m.rows.flatMap((r) => (ids.includes(r.id) ? (byId.has(r.id) ? [byId.get(r.id)!] : []) : [r])) }
              : m,
          );
        } catch {
          // The next event or the backup refresh tries again.
        }
      }, SETTLE_MS);
    },
    [api, base],
  );
  useEffect(() => () => clearTimeout(pending.current.timer), []);

  useLiveEvents((signal) => {
    switch (signal.type) {
      case "conversation_updated":
        refresh(signal.conversationId);
        break;
      case "handoff":
      case "assigned":
      case "inbox_changed":
      case "reconnected":
        refresh();
        break;
      case "customer_presence":
        setOnline((o) => ({ ...o, [signal.conversationId]: signal.until }));
        break;
    }
  });

  // The backup refresh: rare while the stream is up, every few seconds while it is down.
  useEffect(() => {
    const timer = setInterval(() => refresh(), connected ? FALLBACK_MS.connected : FALLBACK_MS.disconnected);
    return () => clearInterval(timer);
  }, [connected, refresh]);

  // Only the rows in (and just around) the scrolled window are in the page.
  const scroller = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- the virtualizer's own state drives its re-renders
  const virtual = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_ESTIMATE,
    getItemKey: (i) => shown[i]?.id ?? i,
    overscan: 8,
  });

  const row = (c: InboxItem) => (
    <Row
      c={c}
      active={c.id === activeId}
      arrived={arrived.has(c.id)}
      onlineUntil={online[c.id] && (!c.customerOnlineUntil || online[c.id]! > c.customerOnlineUntil) ? online[c.id]! : c.customerOnlineUntil}
      assignee={c.status === "WAITING_FOR_HUMAN" || c.status === "HUMAN_ACTIVE" ? nameOf(c.assignedTo) : null}
    />
  );

  const current = VIEWS.find((v) => v.view === view)!;
  return (
    <div className={cn("min-h-0 flex-col", className)}>
      <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-3">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">Conversations</span>
          {!q && !!counts.data?.[view] && (
            <Badge variant="secondary" className="tabular-nums">
              {counts.data[view]}
            </Badge>
          )}
          <Select value={view} onValueChange={(v) => setView(v as InboxView)}>
            <SelectTrigger size="sm" aria-label="Inbox view" className="ml-auto w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VIEWS.map((v) => (
                <SelectItem key={v.view} value={v.view}>
                  {v.label}
                  {!!counts.data?.[v.view] && <span className="ml-auto pl-3 text-muted-foreground tabular-nums">{counts.data[v.view]}</span>}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <InputGroup className="h-8">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search conversations"
            placeholder="Search name, email or phone"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            maxLength={100}
          />
        </InputGroup>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto p-2">
        {error && !data ? (
          <ErrorState message={error.message} onRetry={reload} />
        ) : (
          <Skullet data={first} sample={SAMPLE} id="conversations-inbox" label="Loading conversations">
            {(page) =>
              page === SAMPLE ? (
                <ul className="flex flex-col gap-0.5">
                  {SAMPLE.data.map((c) => (
                    <li key={c.id}>{row(c)}</li>
                  ))}
                </ul>
              ) : shown.length === 0 ? (
                q ? (
                  <EmptyState icon={SearchX} title="No conversations match" description={`Nothing in ${current.label} matches “${q}”. Try another view or spelling.`} />
                ) : (
                  <EmptyState icon={Inbox} title={current.empty} description="This list updates by itself as conversations come in." />
                )
              ) : (
                <ul className="relative" style={{ height: virtual.getTotalSize() }}>
                  {virtual.getVirtualItems().map((item) => {
                    const c = shown[item.index]!;
                    return (
                      <li
                        key={item.key}
                        data-index={item.index}
                        ref={virtual.measureElement}
                        className={cn(
                          "absolute inset-x-0 top-0 pb-0.5",
                          arrived.has(c.id) && c.unread && c.id !== activeId && "grid motion-safe:animate-[row-arrive_0.45s_ease-out]",
                        )}
                        style={{ transform: `translateY(${item.start}px)` }}
                      >
                        {row(c)}
                      </li>
                    );
                  })}
                </ul>
              )
            }
          </Skullet>
        )}
        {nextCursor && shown.length > 0 && <LoadOnView onView={loadMore} loading={loadingMore} label="Loading more conversations" />}
      </div>
    </div>
  );
}

/**
 * One conversation: the name, how long ago, the latest message, and a status dot whose tooltip has the rest (status,
 * employee, who has it, the handoff, online). Memoized: a refresh redraws only rows whose data changed, and times every 30 s.
 */
const Row = memo(function Row({
  c,
  active,
  arrived,
  onlineUntil,
  assignee,
}: {
  c: InboxItem;
  active: boolean;
  arrived: boolean;
  onlineUntil: string | null;
  assignee: string | null;
}) {
  const now = useNow(30_000);
  // The customer; a conversation with no customer (test chat, API) goes by its AI employee, and the title moves to the tooltip.
  const name = c.customer?.name ?? c.customer?.externalId ?? c.employee.name;
  // The open conversation counts as read: opening it marks it read on the server.
  const unread = c.unread && !active;
  const online = onlineUntil !== null && Date.parse(onlineUntil) > now;
  const recent = !online && c.status !== "RESOLVED" && now - Date.parse(c.updatedAt) < RECENT_MS;
  const details = [
    !c.customer && c.title,
    CONVERSATION_STATUS_LABELS[c.status],
    `${CHANNEL_LABELS[c.channel] ?? c.channel} · ${c.employee.name}`,
    c.demoLink && `Demo link: ${c.demoLink.label}`,
    assignee && `Assigned: ${assignee}`,
    c.handoff && `${HANDOFF_TRIGGER_LABELS[c.handoff.trigger]}, handed off ${timeAgo(c.handoff.requestedAt, now)}`,
    online ? "Online now" : recent ? "Recent activity" : null,
    unread && "Unread",
  ].filter((d): d is string => Boolean(d));
  return (
    <Link
      href={`/conversations/${c.id}`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 rounded-lg p-2.5 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none",
        active && "bg-muted hover:bg-muted",
        arrived && unread && "min-h-0 overflow-hidden border border-dashed border-info/60",
      )}
    >
      <Avatar>
        <AvatarFallback className="bg-muted-foreground/15 text-xs font-medium text-foreground">{initials(name)}</AvatarFallback>
      </Avatar>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm">
          <span className={cn("truncate", unread ? "font-semibold" : "font-medium")}>{name}</span>
          <span className={cn("ml-auto shrink-0 text-xs tabular-nums", unread ? "font-medium text-foreground" : "text-muted-foreground")}>
            {shortAgo(c.updatedAt, now)}
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span className={cn("min-w-0 flex-1 truncate text-xs", unread ? "text-foreground" : "text-muted-foreground")}>
            {c.lastMessage
              ? `${c.lastMessage.role === "AGENT" ? "Agent: " : ""}${c.lastMessage.content}`
              : "No messages yet"}
          </span>
          {/* The status colour; a ring when a web chat visitor is online now. Hover for the details. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={cn("size-2 shrink-0 rounded-full", STATUS_DOTS[c.status], online && "ring-2 ring-info ring-offset-1 ring-offset-background")}
              />
            </TooltipTrigger>
            <TooltipContent side="right" className="flex flex-col gap-0.5">
              {details.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </TooltipContent>
          </Tooltip>
          <span className="sr-only">{details.join(". ")}</span>
        </span>
      </span>
    </Link>
  );
});

/** "now", "45s", "12m", "3h", "2d", "5w": short, like a chat app's list. */
function shortAgo(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return "now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d`;
  return `${Math.floor(s / (7 * 86_400))}w`;
}
