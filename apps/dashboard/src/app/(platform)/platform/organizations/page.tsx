"use client";

// Phase 19: every organization on the platform with its plan and activity. Customer content is never shown here.
import { PLANS, type PlanId, type PlatformOrganization, type PlatformOrganizationPage, type PlatformOrganizationSummary } from "@workforce/shared";
import { Building2, ChevronRight, CircleCheck, Copy, CreditCard, EllipsisVertical, ExternalLink, Search, SearchX, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { toast } from "sonner";
import { RelativeTime } from "@/components/customers/meta";
import { count, PlanBadge, PlatformAvatar, usd } from "@/components/platform/meta";
import { EmptyState, ErrorState, PageHeader, StatTile } from "@/components/states";
import { TablePager, useCursorPaged, type Pager } from "@/components/table-pager";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApiQuery } from "@/lib/api";

type Status = "all" | "active" | "suspended";
const PLAN_IDS = Object.keys(PLANS) as PlanId[];
const orgHref = (id: string) => `/platform/organizations/${encodeURIComponent(id)}`;

// Stands in for the real list so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: PlatformOrganizationPage = {
  data: Array.from({ length: 6 }, (_, i) => ({
    id: `org_sample${i}`,
    name: "Sample organization",
    createdAt: "2026-01-01T00:00:00.000Z",
    status: "ACTIVE",
    suspended: false,
    plan: "starter",
    billingStatus: "active",
    employees: 3,
    workspaces: 1,
    conversations30d: 120,
    billedUsd: 12.5,
    lastActivityAt: "2026-01-01T00:00:00.000Z",
  })),
  nextCursor: null,
  prevCursor: null,
};

export default function PlatformOrganizationsPage() {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [plan, setPlan] = useState<PlanId | "all">("all");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const summary = useApiQuery<PlatformOrganizationSummary>("/platform/organizations/summary");
  const paged = useCursorPaged(`${search}:${status}:${plan}`);
  const filters = `${status === "all" ? "" : `status=${status}&`}${plan === "all" ? "" : `plan=${plan}&`}${search ? `q=${encodeURIComponent(search)}&` : ""}`;
  const { data, error, loading, reload } = useApiQuery<PlatformOrganizationPage>(`/platform/organizations?${filters}${paged.query}`, { keepPrevious: true });
  const s = summary.data;
  const noNumber = summary.error ? "—" : <Skeleton className="h-8 w-16" />;
  const pager = paged.pager({
    nextCursor: loading ? null : (data?.nextCursor ?? null), prevCursor: loading ? null : (data?.prevCursor ?? null),
    rows: loading ? 1 : (data?.data.length ?? 1),
    // The summary counts the whole platform, so it is the total only with no search or plan filter.
    total: s && !search && plan === "all" ? (status === "all" ? s.total : status === "active" ? s.active : s.suspended) : undefined,
  });
  const filtered = Boolean(search) || status !== "all" || plan !== "all";
  const paying = s ? PLAN_IDS.filter((p) => p !== "free").reduce((n, p) => n + s.byPlan[p], 0) : 0;
  const clear = () => {
    setQuery("");
    setStatus("all");
    setPlan("all");
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Organizations" description="Every organization on the platform: plan, usage, limits and health. Customer content is never shown here." />

      <section aria-label="Summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Organizations" icon={Building2} value={s ? count(s.total) : noNumber} hint={s ? `${count(s.newLast30Days)} new in 30 days` : undefined} />
        <StatTile label="Active" icon={CircleCheck} value={s ? count(s.active) : noNumber} hint="Working normally" />
        <StatTile label="Suspended" icon={ShieldAlert} value={s ? count(s.suspended) : noNumber} hint="Read-only, no AI replies" />
        <StatTile
          label="Paying"
          icon={CreditCard}
          value={s ? count(paying) : noNumber}
          hint={s ? PLAN_IDS.filter((p) => p !== "free").map((p) => `${PLANS[p].name} ${s.byPlan[p]}`).join(" · ") : undefined}
        />
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <InputGroup className="sm:max-w-sm">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or id" aria-label="Search organizations" maxLength={200} />
        </InputGroup>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={plan} onValueChange={(v) => setPlan(v as PlanId | "all")}>
            <SelectTrigger size="sm" className="w-36" aria-label="Filter by plan">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All plans</SelectItem>
              {PLAN_IDS.map((p) => (
                <SelectItem key={p} value={p}>
                  {PLANS[p].name}
                  {s && <span className="text-muted-foreground tabular-nums">{s.byPlan[p]}</span>}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <ToggleGroup type="single" variant="outline" size="sm" value={status} onValueChange={(v) => v && setStatus(v as Status)} aria-label="Filter by status">
            <ToggleGroupItem value="all" className="px-3">
              All
            </ToggleGroupItem>
            <ToggleGroupItem value="active" className="px-3">
              Active
              {s && <span className="text-muted-foreground tabular-nums">{count(s.active)}</span>}
            </ToggleGroupItem>
            <ToggleGroupItem value="suspended" className="px-3">
              Suspended
              {s && <span className="text-muted-foreground tabular-nums">{count(s.suspended)}</span>}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>

      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="platform-organizations" label="Loading organizations">
          {(page) =>
            page.data.length === 0 ? (
              filtered ? (
                <EmptyState icon={SearchX} title="No organizations match" description={search ? `Nothing found for “${search}” with these filters.` : "Nothing matches these filters."}>
                  <Button variant="outline" onClick={clear}>
                    Clear filters
                  </Button>
                </EmptyState>
              ) : (
                <EmptyState icon={Building2} title="No organizations yet" description="Organizations appear after their first sign-in." />
              )
            ) : (
              <OrganizationTable rows={page.data} pager={pager} loading={loading} />
            )
          }
        </Skullet>
      )}
    </div>
  );
}

function OrganizationTable({ rows, pager, loading }: { rows: PlatformOrganization[]; pager: Pager; loading: boolean }) {
  const router = useRouter();
  const copy = (id: string) => navigator.clipboard.writeText(id).then(() => toast.success("Organization id copied"));
  return (
    <Card className={`gap-0 py-0 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Organization</TableHead>
            <TableHead>Plan</TableHead>
            {/* Breakpoints are the viewport's, which includes the sidebar: one step later than usual so the table fits its card. */}
            <TableHead className="hidden text-right xl:table-cell">Employees</TableHead>
            <TableHead className="hidden text-right lg:table-cell">Conversations, 30 days</TableHead>
            <TableHead className="hidden text-right md:table-cell">Billed this period</TableHead>
            <TableHead className="text-right">Last activity</TableHead>
            <TableHead className="w-20">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((o) => (
            <TableRow key={o.id} className="group">
              <TableCell className="max-w-72">
                <Link href={orgHref(o.id)} className="flex min-w-0 items-center gap-3">
                  <PlatformAvatar name={o.name} kind="organization" />
                  <span className="flex min-w-0 flex-col">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium group-hover:underline">{o.name}</span>
                      {o.suspended && <Badge variant="destructive">Suspended</Badge>}
                    </span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{o.id}</span>
                  </span>
                </Link>
              </TableCell>
              <TableCell>
                <span className="flex flex-col items-start gap-0.5">
                  <PlanBadge plan={o.plan} />
                  {o.billingStatus !== "active" && <span className="text-xs text-warning">{o.billingStatus.replace(/_/g, " ")}</span>}
                </span>
              </TableCell>
              <TableCell className="hidden text-right tabular-nums xl:table-cell">
                {count(o.employees)}
                <span className="block text-xs text-muted-foreground">
                  {o.workspaces} {o.workspaces === 1 ? "workspace" : "workspaces"}
                </span>
              </TableCell>
              <TableCell className="hidden text-right tabular-nums lg:table-cell">{count(o.conversations30d)}</TableCell>
              <TableCell className="hidden text-right tabular-nums md:table-cell">{usd(o.billedUsd)}</TableCell>
              <TableCell className="text-right text-muted-foreground">{o.lastActivityAt ? <RelativeTime iso={o.lastActivityAt} /> : "No activity"}</TableCell>
              <TableCell>
                <span className="flex items-center justify-end gap-1">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${o.name}`}>
                        <EllipsisVertical aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => router.push(orgHref(o.id))}>
                        <ExternalLink aria-hidden />
                        Open
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => copy(o.id)}>
                        <Copy aria-hidden />
                        Copy organization id
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  {/* The name is the link; the chevron only hints the row opens. */}
                  <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <TablePager {...pager} className="px-4 pb-3" />
    </Card>
  );
}
