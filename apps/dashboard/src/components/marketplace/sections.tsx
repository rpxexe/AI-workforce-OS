"use client";

// Phase 18: the marketplace tabs: browse, installed, publishing, platform review and activity.
import {
  MARKETPLACE_CATEGORIES,
  MARKETPLACE_INDUSTRIES,
  type InstalledTemplate,
  type ListingSummary,
  type MarketplaceAuditEntry,
  type MarketplaceCategory,
  type PublisherListing,
  type ReviewQueue,
  type VersionStatus,
} from "@workforce/shared";
import { ClipboardCheck, History, PackageOpen, Search, Store, TriangleAlert, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { formatDate } from "@/components/employees/meta";
import { timeAgo } from "@/components/inbox/meta";
import { UpgradeSheet } from "@/components/marketplace/install";
import { installsLabel, priceLabel, Rating } from "@/components/marketplace/meta";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useApi, useApiQuery } from "@/lib/api";

const STATUS: Record<VersionStatus, { label: string; variant: "secondary" | "outline" | "destructive" }> = {
  PENDING_REVIEW: { label: "In review", variant: "outline" },
  APPROVED: { label: "Approved", variant: "secondary" },
  REJECTED: { label: "Rejected", variant: "destructive" },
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
      ) : !data ? (
        <LoadingState />
      ) : data.length === 0 ? (
        <EmptyState icon={Store} title="No templates found" description="Approved templates from publishers appear here." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((l) => (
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
    </div>
  );
}

export function Installed({ workspaceId, isAdmin }: { workspaceId: string; isAdmin: boolean }) {
  const { data, error, reload } = useApiQuery<InstalledTemplate[]>(`/workspaces/${workspaceId}/marketplace/installs`);
  const [upgrading, setUpgrading] = useState<InstalledTemplate | null>(null);
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <LoadingState />;
  if (data.length === 0) return <EmptyState icon={PackageOpen} title="Nothing installed yet" description="Templates you install appear here, with updates when publishers release them." />;
  return (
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
            {data.map((i) => (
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
      <UpgradeSheet install={upgrading} workspaceId={workspaceId} onClose={() => setUpgrading(null)} onDone={reload} />
    </Card>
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
  if (!data) return <LoadingState />;
  if (data.length === 0)
    return (
      <EmptyState icon={Upload} title="You have not published anything" description="Share an AI employee template with other organizations. Each version is scanned and reviewed before it is listed.">
        {action}
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-4">
      <div>{action}</div>
      {data.map((l) => {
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
  );
}

/** Platform reviewers only: pending versions with the scan's findings, open reports, suspended listings. */
export function Review() {
  const api = useApi();
  const { data, error, reload } = useApiQuery<ReviewQueue>("/marketplace/review");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const run = (path: string, body: unknown, toast: string) => api(path, { method: "POST", body, toast }).then(reload, () => undefined);
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <LoadingState />;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Versions to review</CardTitle>
          <CardDescription>Read the template texts as instructions to a model: look for data being sent elsewhere, hidden goals, and misleading claims.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {data.pending.length === 0 && <EmptyState icon={ClipboardCheck} title="Nothing to review" description="Submitted versions appear here." />}
          {data.pending.map((v) => (
            <Card key={v.id} className="shadow-none">
              <CardHeader>
                <CardTitle>
                  {v.name} {v.version}
                </CardTitle>
                <CardDescription>
                  by {v.publisher} · submitted {timeAgo(v.createdAt)} · tools: {v.requiredPermissions.join(", ") || "none"}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {v.findings.map((f, i) => (
                  <Alert key={i} className={f.severity === "warn" ? "border-warning/30 bg-warning/5" : undefined}>
                    <TriangleAlert className="text-warning" aria-hidden />
                    <AlertTitle>{f.message}</AlertTitle>
                    <AlertDescription>
                      <code className="font-mono text-xs">{f.field}</code>
                    </AlertDescription>
                  </Alert>
                ))}
                <Collapsible>
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm">
                      Show the full package
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <pre className="max-h-96 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
                      {JSON.stringify({ ...v, findings: undefined, id: undefined, status: undefined }, null, 2)}
                    </pre>
                  </CollapsibleContent>
                </Collapsible>
                <Textarea placeholder="Notes for the publisher (required to reject)" value={notes[v.id] ?? ""} onChange={(e) => setNotes({ ...notes, [v.id]: e.target.value })} />
              </CardContent>
              <CardFooter className="gap-2">
                <Button onClick={() => run(`/marketplace/review/versions/${v.id}`, { decision: "approve", notes: notes[v.id] ?? "" }, `${v.name} ${v.version} approved`)}>Approve</Button>
                <Button variant="outline" onClick={() => run(`/marketplace/review/versions/${v.id}`, { decision: "reject", notes: notes[v.id] ?? "" }, `${v.name} ${v.version} rejected`)}>
                  Reject
                </Button>
              </CardFooter>
            </Card>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Abuse and security reports</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {data.reports.length === 0 && <p className="text-sm text-muted-foreground">No open reports.</p>}
          {data.reports.map((r) => (
            <Card key={r.id} className="shadow-none">
              <CardHeader>
                <CardTitle>{r.listingName}</CardTitle>
                <CardDescription>
                  {r.reason.replace("_", " ")} · {timeAgo(r.createdAt)}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <p className="text-sm whitespace-pre-wrap">{r.details}</p>
                <Input placeholder="What was done" value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
              </CardContent>
              <CardFooter className="gap-2">
                <Button variant="destructive" onClick={() => run(`/marketplace/review/listings/${r.listingId}/status`, { suspended: true, reason: notes[r.id] || r.reason }, "Listing suspended")}>
                  Suspend listing
                </Button>
                <Button variant="outline" onClick={() => run(`/marketplace/review/reports/${r.id}/resolve`, { resolution: notes[r.id] ?? "" }, "Report resolved")}>
                  Resolve
                </Button>
              </CardFooter>
            </Card>
          ))}
        </CardContent>
      </Card>

      {data.suspended.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Suspended listings</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col divide-y">
            {data.suspended.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="text-sm">
                  <span className="font-medium">{l.name}</span> <span className="text-muted-foreground">{l.reason}</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => run(`/marketplace/review/listings/${l.id}/status`, { suspended: false }, "Listing reinstated")}>
                  Reinstate
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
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
  const { data, error, reload } = useApiQuery<MarketplaceAuditEntry[]>("/marketplace/audit");
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <LoadingState />;
  if (data.length === 0) return <EmptyState icon={History} title="No marketplace activity" description="Installs, upgrades, submissions, reviews and reports by your organization are logged here." />;
  return (
    <Card>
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
            {data.map((a) => (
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
      </CardContent>
    </Card>
  );
}
