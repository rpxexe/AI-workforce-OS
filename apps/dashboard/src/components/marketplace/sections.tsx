"use client";

// Phase 18: the marketplace tabs: browse, installed, publishing and activity. Review lives in the platform area.
import {
  MARKETPLACE_CATEGORIES,
  MARKETPLACE_INDUSTRIES,
  type InstalledTemplate,
  type ListingSummary,
  type MarketplaceAuditPage,
  type MarketplaceCategory,
  type PublisherListing,
  type VersionStatus,
} from "@workforce/shared";
import { History, PackageOpen, Search, Store, TriangleAlert, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { formatDate } from "@/components/employees/meta";
import { timeAgo } from "@/components/inbox/meta";
import { UpgradeSheet } from "@/components/marketplace/install";
import { installsLabel, priceLabel, Rating } from "@/components/marketplace/meta";
import { SAMPLE_PUBLISHED, SAMPLE_VERSION } from "@/components/marketplace/samples";
import { EmptyState, ErrorState } from "@/components/states";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LogPeriodSelect, useLogPeriod } from "@/components/log-period";
import { TablePager, useCursorPaged } from "@/components/table-pager";
import { useApiQuery } from "@/lib/api";

const STATUS: Record<VersionStatus, { label: string; variant: "secondary" | "outline" | "destructive" }> = {
  PENDING_REVIEW: { label: "In review", variant: "outline" },
  APPROVED: { label: "Approved", variant: "secondary" },
  REJECTED: { label: "Rejected", variant: "destructive" },
};

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE_LISTINGS: ListingSummary[] = Array.from({ length: 6 }, (_, i) => ({
  id: `sample-${i}`,
  publisher: "Sample publisher",
  name: SAMPLE_VERSION.name,
  description: SAMPLE_VERSION.description,
  category: SAMPLE_VERSION.category,
  industry: SAMPLE_VERSION.industry,
  version: SAMPLE_VERSION.version,
  pricing: SAMPLE_VERSION.pricing,
  rating: 4.5,
  ratingCount: 3,
  installs: 12,
}));
const SAMPLE_INSTALLS: InstalledTemplate[] = Array.from({ length: 4 }, (_, i) => ({
  id: `sample-${i}`,
  listingId: null,
  listingName: "Sample template",
  employeeId: "sample",
  employeeName: "Sample employee",
  version: "1.0.0",
  permissions: [],
  config: {},
  installedAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  update: null,
  suspended: false,
  payment: null,
}));
const SAMPLE_ACTIVITY: MarketplaceAuditPage = {
  data: Array.from({ length: 8 }, (_, i) => ({ id: `sample-${i}`, actorId: "sample_user_id_0001", action: "install", listingId: null, targetId: "", detail: { version: "1.0.0" }, createdAt: "2026-01-01T00:00:00.000Z" })),
  nextCursor: null,
  prevCursor: null,
};

export function Browse() {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<MarketplaceCategory | "all">("all");
  const params = new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(category !== "all" && { category }) });
  const { data, error, reload } = useApiQuery<ListingSummary[]>(`/marketplace/listings?${params}`, { keepPrevious: true });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <InputGroup className="sm:max-w-sm">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search templates" aria-label="Search templates" value={q} onChange={(e) => setQ(e.target.value)} />
        </InputGroup>
        <Select value={category} onValueChange={(v) => setCategory(v as MarketplaceCategory | "all")}>
          <SelectTrigger className="sm:w-56" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {Object.entries(MARKETPLACE_CATEGORIES).map(([k, label]) => (
              <SelectItem key={k} value={k}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : data?.length === 0 ? (
        <EmptyState icon={Store} title="No templates found" description="Approved templates from publishers appear here." />
      ) : (
        <Skullet data={data} sample={SAMPLE_LISTINGS} id="marketplace-browse" label="Loading templates">
          {(listings) => (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {listings.map((l) => (
                <Card key={l.id}>
                  <CardHeader>
                    <CardTitle>
                      <Link href={`/marketplace/${l.id}`} className="hover:underline">
                        {l.name}
                      </Link>
                    </CardTitle>
                    <CardDescription>
                      by {l.publisher} · v{l.version}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col gap-3">
                    <p className="line-clamp-3 text-sm text-muted-foreground">{l.description}</p>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="secondary">{MARKETPLACE_CATEGORIES[l.category]}</Badge>
                      <Badge variant="outline">{MARKETPLACE_INDUSTRIES[l.industry]}</Badge>
                    </div>
                  </CardContent>
                  <CardFooter className="justify-between gap-2 text-sm">
                    <Rating rating={l.rating} count={l.ratingCount} />
                    <span className="text-muted-foreground">
                      {priceLabel(l.pricing)} · {installsLabel(l.installs)}
                    </span>
                  </CardFooter>
                </Card>
              ))}
            </div>
          )}
        </Skullet>
      )}
    </div>
  );
}

export function Installed({ workspaceId, isAdmin }: { workspaceId: string; isAdmin: boolean }) {
  const { data, error, reload } = useApiQuery<InstalledTemplate[]>(`/workspaces/${workspaceId}/marketplace/installs`);
  const [upgrading, setUpgrading] = useState<InstalledTemplate | null>(null);
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (data?.length === 0) return <EmptyState icon={PackageOpen} title="Nothing installed yet" description="Templates you install appear here, with updates when publishers release them." />;
  return (
    <>
      <Skullet data={data} sample={SAMPLE_INSTALLS} id="marketplace-installed" label="Loading installed templates">
        {(installs) => (
          <Card>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Template</TableHead>
                    <TableHead>Version</TableHead>
                    <TableHead>Tools allowed</TableHead>
                    <TableHead>Installed</TableHead>
                    <TableHead className="text-right">Update</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {installs.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell className="font-medium">
                        <Link href={`/employees/${i.employeeId}`} className="hover:underline">
                          {i.employeeName}
                        </Link>
                      </TableCell>
                      <TableCell>
                        {i.listingId && !i.suspended ? <Link href={`/marketplace/${i.listingId}`} className="hover:underline">{i.listingName}</Link> : i.listingName}
                        {i.suspended && (
                          <Badge variant="destructive" className="ml-2">
                            Suspended
                          </Badge>
                        )}
                        {i.payment?.lapsed && (
                          <Badge variant="destructive" className="ml-2">
                            Unpaid, paused
                          </Badge>
                        )}
                        {i.payment?.model === "monthly" && !i.payment.lapsed && i.payment.paidUntil && (
                          <div className="text-xs text-muted-foreground">Paid until {formatDate(i.payment.paidUntil)}</div>
                        )}
                      </TableCell>
                      <TableCell>{i.version}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{i.permissions.join(", ") || "None"}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatDate(i.installedAt)}</TableCell>
                      <TableCell className="text-right">
                        {i.update ? (
                          isAdmin ? (
                            <Button size="sm" variant="outline" onClick={() => setUpgrading(i)}>
                              Review {i.update.version}
                            </Button>
                          ) : (
                            <Badge variant="outline">{i.update.version} available</Badge>
                          )
                        ) : (
                          <span className="text-sm text-muted-foreground">Up to date</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </Skullet>
      <UpgradeSheet install={upgrading} workspaceId={workspaceId} onClose={() => setUpgrading(null)} onDone={reload} />
    </>
  );
}

export function Publishing() {
  const { data, error, reload } = useApiQuery<PublisherListing[]>("/marketplace/publisher/listings");
  const action = (
    <Button asChild>
      <Link href="/marketplace/publish">
        <Upload />
        New listing
      </Link>
    </Button>
  );
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (data?.length === 0)
    return (
      <EmptyState icon={Upload} title="You have not published anything" description="Share an AI employee template with other organizations. Each version is scanned and reviewed before it is listed.">
        {action}
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-4">
      <div>{action}</div>
      <Skullet data={data} sample={[SAMPLE_PUBLISHED, { ...SAMPLE_PUBLISHED, id: "sample-2" }]} id="marketplace-publishing" label="Loading your listings">
        {(listings) => (
          <div className="flex flex-col gap-4">
            {listings.map((l) => {
              const latest = l.versions[0]!;
              return (
                <Card key={l.id}>
                  <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
                    <div>
                      <CardTitle>{latest.name}</CardTitle>
                      <CardDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{installsLabel(l.installs)}</span>
                        <span aria-hidden>·</span>
                        <Rating rating={l.rating} count={l.ratingCount} />
                      </CardDescription>
                    </div>
                    {l.status === "ACTIVE" && (
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/marketplace/publish?listing=${l.id}`}>New version</Link>
                      </Button>
                    )}
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    {l.status === "SUSPENDED" && (
                      <Alert variant="destructive">
                        <TriangleAlert aria-hidden />
                        <AlertDescription>Suspended by the platform team: {l.suspendedReason}</AlertDescription>
                      </Alert>
                    )}
                    <div className="overflow-x-auto">
                    <Table className="min-w-[640px] table-fixed">
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-24">Version</TableHead>
                          <TableHead className="w-28">Status</TableHead>
                          <TableHead>Scan</TableHead>
                          <TableHead>Reviewer notes</TableHead>
                          <TableHead className="w-32 text-right">Submitted</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {l.versions.map((v) => (
                          <TableRow key={v.id}>
                            <TableCell>{v.version}</TableCell>
                            <TableCell>
                              <Badge variant={STATUS[v.status].variant}>{STATUS[v.status].label}</Badge>
                            </TableCell>
                            <TableCell className="text-xs whitespace-normal text-muted-foreground">
                              {v.findings.length ? (
                                <ul className="flex flex-col gap-0.5">
                                  {v.findings.map((f, i) => (
                                    <li key={i}>{f.message}</li>
                                  ))}
                                </ul>
                              ) : (
                                "No findings"
                              )}
                            </TableCell>
                            <TableCell className="text-sm whitespace-normal">{v.reviewNotes ?? ""}</TableCell>
                            <TableCell className="text-right text-sm text-muted-foreground">{timeAgo(v.createdAt)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </Skullet>
    </div>
  );
}

const ACTION_LABELS: Record<string, string> = {
  "listing.create": "Listing created",
  "version.submit": "Version submitted",
  "version.approve": "Version approved",
  "version.reject": "Version rejected",
  "listing.suspend": "Listing suspended",
  "listing.reinstate": "Listing reinstated",
  install: "Installed",
  upgrade: "Upgraded",
  "review.save": "Review saved",
  "report.create": "Report sent",
  "report.resolve": "Report resolved",
};

/** { version: "1.1.0", findings: 3 } -> "version 1.1.0 · findings 3"; ids are left out. */
const detailText = (detail: Record<string, unknown>) =>
  Object.entries(detail)
    .filter(([k, v]) => !/id$/i.test(k) && v !== "" && v !== null && !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()} ${Array.isArray(v) ? v.join(", ") : String(v)}`)
    .join(" · ");

export function Activity() {
  const period = useLogPeriod();
  const paged = useCursorPaged(period.period);
  const { data, error, loading, reload } = useApiQuery<MarketplaceAuditPage>(`/marketplace/audit?${paged.query}${period.query}`, { keepPrevious: true });
  const pager = paged.pager({
    nextCursor: loading ? null : (data?.nextCursor ?? null),
    prevCursor: loading ? null : (data?.prevCursor ?? null),
    rows: loading ? 1 : (data?.data.length ?? 1),
  });
  if (error && !data) return <ErrorState message={error.message} onRetry={reload} />;
  if (data?.data.length === 0 && period.period === "all")
    return <EmptyState icon={History} title="No marketplace activity" description="Installs, upgrades, submissions, reviews and reports by your organization are logged here." />;
  return (
    <Skullet data={data} sample={SAMPLE_ACTIVITY} id="marketplace-activity" label="Loading marketplace activity">
      {(page) => (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-end gap-3">
            <LogPeriodSelect period={period.period} onChange={period.choose} />
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.data.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="text-sm text-muted-foreground">{timeAgo(a.createdAt)}</TableCell>
                    <TableCell>
                      <Badge variant={a.action.endsWith("reject") || a.action.endsWith("suspend") || a.action.startsWith("report") ? "outline" : "secondary"}>{ACTION_LABELS[a.action] ?? a.action}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">{a.actorId}</TableCell>
                    <TableCell className="max-w-md text-sm whitespace-normal text-muted-foreground">{detailText(a.detail)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePager {...pager} />
          </CardContent>
        </Card>
      )}
    </Skullet>
  );
}
