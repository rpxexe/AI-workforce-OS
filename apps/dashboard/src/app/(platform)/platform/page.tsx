"use client";

// Phase 19: the platform area, for the people who operate Avoxbot. Every organization with its plan and activity, what platform
// admins did, and the platform admins themselves. The shell has already checked the platform session.
import { PLANS, type PlatformAuditPage, type PlatformOrganizationPage } from "@workforce/shared";
import { Building2, ChevronRight, History, Search, SearchX } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { RelativeTime } from "@/components/customers/meta";
import { PlatformAdmins } from "@/components/platform/admins";
import { AuditTable } from "@/components/platform/audit-table";
import { EmptyState, ErrorState, LoadingState, PageHeader } from "@/components/states";
import { TablePager, useCursorPaged } from "@/components/table-pager";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApiQuery } from "@/lib/api";

type Status = "all" | "active" | "suspended";

export default function PlatformPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Platform" description="Every organization on the platform: plan, usage, limits and health. Customer content is never shown here." />
      <Tabs defaultValue="organizations">
        <TabsList>
          <TabsTrigger value="organizations">Organizations</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
          <TabsTrigger value="admins">Admins</TabsTrigger>
        </TabsList>
        <TabsContent value="organizations" className="mt-4">
          <Organizations />
        </TabsContent>
        <TabsContent value="activity" className="mt-4">
          <Activity />
        </TabsContent>
        <TabsContent value="admins" className="mt-4">
          <PlatformAdmins />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Organizations() {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("all");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const paged = useCursorPaged(`${search}:${status}`);
  const { data, error, loading, reload } = useApiQuery<PlatformOrganizationPage>(
    `/platform/organizations?${status === "all" ? "" : `status=${status}&`}${paged.query}${search ? `&q=${encodeURIComponent(search)}` : ""}`,
    { keepPrevious: true },
  );
  const pager = paged.pager({ nextCursor: loading ? null : (data?.nextCursor ?? null), rows: loading ? 1 : (data?.data.length ?? 1) });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InputGroup className="sm:max-w-sm">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or id" aria-label="Search organizations" maxLength={200} />
        </InputGroup>
        <ToggleGroup type="single" variant="outline" size="sm" value={status} onValueChange={(v) => v && setStatus(v as Status)} aria-label="Filter organizations">
          <ToggleGroupItem value="all" className="px-3">All</ToggleGroupItem>
          <ToggleGroupItem value="active" className="px-3">Active</ToggleGroupItem>
          <ToggleGroupItem value="suspended" className="px-3">Suspended</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : !data ? (
        <LoadingState />
      ) : data.data.length === 0 ? (
        <EmptyState icon={search ? SearchX : Building2} title="No organizations" description={search ? `Nothing matches “${search}”.` : "Organizations appear after their first sign-in."} />
      ) : (
        <Card className={`gap-0 py-0 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Organization</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Employees</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Workspaces</TableHead>
                <TableHead className="text-right">Last activity</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Opens</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.data.map((o) => (
                <TableRow key={o.id} className="group">
                  <TableCell className="max-w-72">
                    <Link href={`/platform/organizations/${encodeURIComponent(o.id)}`} className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium group-hover:underline">{o.name}</span>
                        {o.suspended && <Badge variant="destructive">Suspended</Badge>}
                      </span>
                      <span className="truncate font-mono text-xs text-muted-foreground">{o.id}</span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-col">
                      <span>{PLANS[o.plan].name}</span>
                      {o.billingStatus !== "active" && <span className="text-xs text-muted-foreground">{o.billingStatus}</span>}
                    </span>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums lg:table-cell">{o.employees}</TableCell>
                  <TableCell className="hidden text-right tabular-nums lg:table-cell">{o.workspaces}</TableCell>
                  <TableCell className="text-right text-muted-foreground">{o.lastActivityAt ? <RelativeTime iso={o.lastActivityAt} /> : "—"}</TableCell>
                  <TableCell>
                    <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pager} className="px-4 pb-3" />
        </Card>
      )}
    </div>
  );
}

function Activity() {
  const paged = useCursorPaged("audit");
  const { data, error, loading, reload } = useApiQuery<PlatformAuditPage>(`/platform/audit?${paged.query}`, { keepPrevious: true });
  const pager = paged.pager({ nextCursor: loading ? null : (data?.nextCursor ?? null), rows: loading ? 1 : (data?.data.length ?? 1) });
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <LoadingState />;
  if (data.data.length === 0) return <EmptyState icon={History} title="No activity yet" description="Suspensions, custom limits and deletions are recorded here." />;
  return (
    <Card className={`gap-0 py-0 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
      <AuditTable rows={data.data} showOrganization />
      <TablePager {...pager} className="px-4 pb-3" />
    </Card>
  );
}
