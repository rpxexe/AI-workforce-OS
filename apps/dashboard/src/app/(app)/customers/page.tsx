"use client";

import { useAuth } from "@/lib/auth-client";
import type { CustomerCounts, CustomerFilter, CustomerPage, CustomerSummary } from "@workforce/shared";
import { Activity, AtSign, Building2, ChevronRight, Download, Mail, Phone, Search, SearchX, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CustomerAvatar, RelativeTime } from "@/components/customers/meta";
import { Skeleton as Skullet } from "skullet/react";
import { EmptyState, ErrorState, PageHeader, StatTile } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { API_URL, useApiQuery } from "@/lib/api";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";
import { toast } from "sonner";
import { TablePager, useCursorPaged, type Pager } from "@/components/table-pager";

// Stands in for the real data so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: CustomerSummary[] = Array.from({ length: 6 }, (_, i) => ({
  id: `sample-${i}`,
  externalId: "+919876543210",
  name: "Priya Sharma",
  email: "priya.sharma@example.com",
  phone: "+919876543210",
  company: "Sharma Textiles",
  lastSeenAt: "2026-01-01T00:00:00.000Z",
}));

// The server filters and counts; each filter shows how many of the search's customers it keeps.
const FILTERS: Record<CustomerFilter, { label: string; count: (c: CustomerCounts) => number }> = {
  all: { label: "All", count: (c) => c.total },
  week: { label: "Seen this week", count: (c) => c.seenThisWeek },
  email: { label: "Has email", count: (c) => c.withEmail },
  phone: { label: "Has phone", count: (c) => c.withPhone },
};
type Filter = CustomerFilter;
const SAMPLE_PAGE: CustomerPage = { data: SAMPLE, nextCursor: null, prevCursor: null };

export default withWorkspace(function CustomersPage({ workspace }) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const base = `/workspaces/${workspace.id}/customers`;
  const isAdmin = useIsAdmin();
  const { getToken } = useAuth();
  const [exporting, setExporting] = useState(false);
  // useApi parses JSON, so the CSV is fetched directly with the same session token.
  const exportLeads = async () => {
    setExporting(true);
    try {
      const res = await fetch(`${API_URL}${base}/leads.csv`, { headers: { authorization: `Bearer ${await getToken()}` } });
      if (!res.ok) throw new Error("Could not export leads. Try again.");
      const url = URL.createObjectURL(await res.blob());
      Object.assign(document.createElement("a"), { href: url, download: `leads-${new Date().toISOString().slice(0, 10)}.csv` }).click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not export leads. Try again.");
    } finally {
      setExporting(false);
    }
  };
  // Cursor pages from the server: each page starts after the last row of the one before, so customers seen or
  // added meanwhile never repeat or skip a row. A new search or filter starts again at page 1 with no cursor.
  const paged = useCursorPaged(`${search}:${filter}`);
  const path = `${base}?filter=${filter}&${paged.query}${search ? `&q=${encodeURIComponent(search)}` : ""}`;
  const { data, error, loading, reload } = useApiQuery<CustomerPage>(path, { keepPrevious: true });
  // Tiles and filter counts: one request per search, not per page or filter.
  const { data: counts } = useApiQuery<CustomerCounts>(`${base}/counts${search ? `?q=${encodeURIComponent(search)}` : ""}`, { keepPrevious: true });
  // While a page loads, `data` is still the previous one: its cursor must not open yet another page.
  const pager = paged.pager({
    nextCursor: loading ? null : (data?.nextCursor ?? null), prevCursor: loading ? null : (data?.prevCursor ?? null),
    rows: loading ? 1 : (data?.data.length ?? 1),
    total: counts && FILTERS[filter].count(counts),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Customers"
        description={`People your AI employees in the ${workspace.name} workspace have talked to, and what they remember about them.`}
      >
        {isAdmin && (
          <Button variant="outline" onClick={exportLeads} disabled={exporting}>
            <Download aria-hidden /> Export leads (CSV)
          </Button>
        )}
      </PageHeader>

      {!error && <Stats counts={counts} search={search} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <InputGroup className="sm:max-w-sm">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, email, phone or company"
            aria-label="Search customers"
            maxLength={100}
          />
        </InputGroup>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={filter}
          onValueChange={(v) => v && setFilter(v as Filter)}
          aria-label="Filter customers"
          className="flex-wrap"
        >
          {(Object.keys(FILTERS) as Filter[]).map((k) => (
            <ToggleGroupItem key={k} value={k} className="px-3">
              {FILTERS[k].label}
              {counts && k !== "all" && <span className="text-muted-foreground tabular-nums">{FILTERS[k].count(counts).toLocaleString()}</span>}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : (
        <Skullet data={data} sample={SAMPLE_PAGE} id="customers-list" label="Loading customers">
          {(page) => (
            <CustomerList
              data={page.data}
              pager={pager}
              search={search}
              filter={filter}
              loading={loading}
              clearFilter={() => setFilter("all")}
            />
          )}
        </Skullet>
      )}
    </div>
  );
});

/** Counts from the server over the whole workspace, or everyone matching the search. */
function Stats({ counts, search }: { counts: CustomerCounts | undefined; search: string }) {
  const count = (pick: (c: CustomerCounts) => number) => (counts ? pick(counts).toLocaleString() : "—");
  return (
    <section aria-label="Customer summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatTile label="Customers" icon={Users} value={count((c) => c.total)} hint={search ? "Matching your search" : "In this workspace"} />
      <StatTile label="Seen this week" icon={Activity} value={count((c) => c.seenThisWeek)} hint="Talked in the last 7 days" />
      <StatTile label="Reachable" icon={AtSign} value={count((c) => c.reachable)} hint="Have an email or phone number" />
      <StatTile label="With a company" icon={Building2} value={count((c) => c.withCompany)} hint="Business customers" />
    </section>
  );
}

function CustomerList({
  data,
  pager,
  search,
  filter,
  loading,
  clearFilter,
}: {
  data: CustomerSummary[];
  pager: Pager;
  search: string;
  filter: Filter;
  loading: boolean;
  clearFilter: () => void;
}) {
  // Page 1 empty: nobody at all (or for the search) under "All"; under another filter, nobody it keeps.
  if (data.length === 0 && filter === "all") {
    return search ? (
      <EmptyState icon={SearchX} title="No customers match" description={`Nobody found for “${search}”. Try part of a name, email or phone number.`} />
    ) : (
      <EmptyState
        icon={Users}
        title="No customers yet"
        description="Customers appear here after they talk to an AI employee by phone, WhatsApp, web chat, email or test chat."
      />
    );
  }
  if (data.length === 0) {
    return (
      <EmptyState icon={SearchX} title={`No customers match “${FILTERS[filter].label}”`} description="Try another filter.">
        <Button variant="outline" onClick={clearFilter}>
          Show all
        </Button>
      </EmptyState>
    );
  }

  return (
    <Card className={`gap-0 py-0 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Customer</TableHead>
            {/* Breakpoints are the viewport's, which includes the 256px sidebar: one step later than usual so the table fits its card. */}
            <TableHead className="hidden lg:table-cell">Contact</TableHead>
            <TableHead className="hidden xl:table-cell">Company</TableHead>
            <TableHead className="text-right">Last seen</TableHead>
            <TableHead className="w-10">
              <span className="sr-only">Opens</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((c) => (
            <TableRow key={c.id} className="group">
              <TableCell className="max-w-64">
                <Link href={`/customers/${c.id}`} className="flex min-w-0 items-center gap-3">
                  <CustomerAvatar customer={c} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium group-hover:underline">{c.name ?? c.externalId}</span>
                    {c.name && <span className="truncate text-xs text-muted-foreground">{c.externalId}</span>}
                  </span>
                </Link>
              </TableCell>
              <TableCell className="hidden max-w-64 text-muted-foreground lg:table-cell">
                {c.email || c.phone ? (
                  <span className="flex min-w-0 flex-col gap-0.5 text-sm">
                    {c.email && (
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Mail className="size-3.5 shrink-0" aria-hidden />
                        <span className="sr-only">Email:</span>
                        <span className="truncate">{c.email}</span>
                      </span>
                    )}
                    {c.phone && (
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Phone className="size-3.5 shrink-0" aria-hidden />
                        <span className="sr-only">Phone:</span>
                        <span className="truncate tabular-nums">{c.phone}</span>
                      </span>
                    )}
                  </span>
                ) : (
                  "—"
                )}
              </TableCell>
              <TableCell className="hidden max-w-48 text-muted-foreground xl:table-cell">
                <span className="block truncate">{c.company ?? "—"}</span>
              </TableCell>
              <TableCell className="text-right text-muted-foreground">
                <RelativeTime iso={c.lastSeenAt} />
              </TableCell>
              <TableCell>
                {/* The name is the link; the chevron only hints the row opens. */}
                <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <TablePager {...pager} className="px-4 pb-3" />
    </Card>
  );
}
