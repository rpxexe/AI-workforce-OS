"use client";

// Marketplace review in the platform area (moved from the organization app's Marketplace page): platform admins marked as
// marketplace reviewers approve or reject submitted versions, resolve reports and suspend or reinstate listings.
import { MARKETPLACE_CATEGORIES, MARKETPLACE_INDUSTRIES, type ReviewQueue } from "@workforce/shared";
import { Ban, Check, ChevronDown, CircleCheck, ClipboardCheck, Flag, PackageSearch, RotateCcw, ShieldAlert, ShieldOff, TriangleAlert, Wrench, X } from "lucide-react";
import { useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { timeAgo } from "@/components/inbox/meta";
import { PlatformAvatar } from "@/components/platform/meta";
import { EmptyState, ErrorState, StatTile } from "@/components/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ApiRequestError, useApi, useApiQuery } from "@/lib/api";

type Pending = ReviewQueue["pending"][number];
type Report = ReviewQueue["reports"][number];

const REASONS: Record<string, string> = {
  malicious: "Malicious",
  data_exfiltration: "Data exfiltration",
  misleading: "Misleading",
  offensive: "Offensive",
  broken: "Broken",
  other: "Other",
};
const label = (map: Record<string, string>, key: string) => map[key] ?? key;

// Stands in for the real queue so Skullet can draw a skeleton the shape of this page; never shown as data.
const REVIEW_SAMPLE: ReviewQueue = { pending: [], reports: [], suspended: [] };

/** Marketplace reviewers only: pending versions with the scan's findings, open reports, suspended listings. */
export function MarketplaceReview() {
  const api = useApi();
  const { data, error, reload } = useApiQuery<ReviewQueue>("/platform/marketplace/review");
  const [busy, setBusy] = useState<string | null>(null);
  /** Runs one decision; `key` marks which button shows the spinner. */
  const run = async (key: string, path: string, body: unknown, toast: string) => {
    setBusy(key);
    await api(path, { method: "POST", body, toast }).then(reload, () => undefined);
    setBusy(null);
  };
  // Decided by the API on each load, so a grant or revoke on the Admins page applies on the next visit.
  if (error instanceof ApiRequestError && error.status === 403)
    return <EmptyState icon={ShieldOff} title="You are not a marketplace reviewer" description="Another platform admin can turn it on for you on the Admins page." />;
  if (error) return <ErrorState message={error.message} onRetry={reload} />;

  return (
    <Skullet data={data} sample={REVIEW_SAMPLE} id="platform-marketplace-review" label="Loading the review queue">
      {(data) => (
        <div className="flex flex-col gap-6">
          <section aria-label="Queue" className="grid gap-3 sm:grid-cols-3">
            <StatTile label="Waiting for review" icon={ClipboardCheck} value={data.pending.length} hint={data.pending.length ? `Oldest ${timeAgo(data.pending[0]!.createdAt)}` : "Nothing waiting"} />
            <StatTile label="Open reports" icon={Flag} value={data.reports.length} hint="Abuse and security reports" />
            <StatTile label="Suspended listings" icon={Ban} value={data.suspended.length} hint="Hidden and not installable" />
          </section>

          <Tabs defaultValue={data.pending.length === 0 && data.reports.length > 0 ? "reports" : "pending"}>
            <TabsList>
              <TabsTrigger value="pending">
                <ClipboardCheck aria-hidden /> Versions
                <span className="text-muted-foreground tabular-nums">{data.pending.length}</span>
              </TabsTrigger>
              <TabsTrigger value="reports">
                <Flag aria-hidden /> Reports
                <span className="text-muted-foreground tabular-nums">{data.reports.length}</span>
              </TabsTrigger>
              <TabsTrigger value="suspended">
                <Ban aria-hidden /> Suspended
                <span className="text-muted-foreground tabular-nums">{data.suspended.length}</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="pending" className="mt-4 flex flex-col gap-4">
              {data.pending.length === 0 ? (
                <EmptyState icon={CircleCheck} title="Nothing to review" description="Submitted versions appear here, oldest first." />
              ) : (
                <>
                  <Alert>
                    <PackageSearch aria-hidden />
                    <AlertTitle>Read the texts as instructions to a model</AlertTitle>
                    <AlertDescription>Look for data being sent elsewhere, hidden goals and misleading claims. The scan catches the obvious; you decide the rest.</AlertDescription>
                  </Alert>
                  {data.pending.map((v) => (
                    <VersionCard key={v.id} v={v} busy={busy} onDecide={(decision, notes) => run(`${v.id}:${decision}`, `/platform/marketplace/versions/${v.id}`, { decision, notes }, `${v.name} ${v.version} ${decision === "approve" ? "approved" : "rejected"}`)} />
                  ))}
                </>
              )}
            </TabsContent>

            <TabsContent value="reports" className="mt-4 flex flex-col gap-4">
              {data.reports.length === 0 ? (
                <EmptyState icon={CircleCheck} title="No open reports" description="Reports from organizations about a listing appear here." />
              ) : (
                data.reports.map((r) => (
                  <ReportCard
                    key={r.id}
                    r={r}
                    busy={busy}
                    onSuspend={(reason) => run(`${r.id}:suspend`, `/platform/marketplace/listings/${r.listingId}/status`, { suspended: true, reason }, "Listing suspended")}
                    onResolve={(resolution) => run(`${r.id}:resolve`, `/platform/marketplace/reports/${r.id}/resolve`, { resolution }, "Report resolved")}
                  />
                ))
              )}
            </TabsContent>

            <TabsContent value="suspended" className="mt-4">
              {data.suspended.length === 0 ? (
                <EmptyState icon={CircleCheck} title="No suspended listings" description="Listings you suspend from a report appear here." />
              ) : (
                <Card className="gap-0 py-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Listing</TableHead>
                        <TableHead className="hidden md:table-cell">Reason</TableHead>
                        <TableHead className="w-32">
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.suspended.map((l) => (
                        <TableRow key={l.id}>
                          <TableCell>
                            <span className="flex min-w-0 items-center gap-3">
                              <PlatformAvatar name={l.name} kind="organization" />
                              <span className="truncate font-medium">{l.name}</span>
                            </span>
                          </TableCell>
                          <TableCell className="hidden max-w-80 truncate text-muted-foreground md:table-cell">{l.reason ?? "—"}</TableCell>
                          <TableCell className="text-right">
                            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run(`${l.id}:reinstate`, `/platform/marketplace/listings/${l.id}/status`, { suspended: false }, "Listing reinstated")}>
                              {busy === `${l.id}:reinstate` ? <Spinner /> : <RotateCcw aria-hidden />} Reinstate
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Card>
              )}
            </TabsContent>
          </Tabs>
        </div>
      )}
    </Skullet>
  );
}

/** One submitted version: who, what it does, what the scan found, the instructions it gives the model, and the decision. */
function VersionCard({ v, busy, onDecide }: { v: Pending; busy: string | null; onDecide: (decision: "approve" | "reject", notes: string) => void }) {
  const [notes, setNotes] = useState("");
  const blocks = v.findings.filter((f) => f.severity === "block").length;
  const warns = v.findings.length - blocks;
  return (
    <Card>
      <CardHeader className="flex flex-row items-start gap-4">
        <PlatformAvatar name={v.name} kind="organization" className="size-11" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <CardTitle className="flex flex-wrap items-center gap-2">
            {v.name}
            <Badge variant="outline" className="font-mono">
              {v.version}
            </Badge>
          </CardTitle>
          <CardDescription>
            by {v.publisher} · submitted {timeAgo(v.createdAt)} · {label(MARKETPLACE_CATEGORIES, v.category)} · {label(MARKETPLACE_INDUSTRIES, v.industry)}
          </CardDescription>
          <div className="flex flex-wrap gap-1.5">
            {v.findings.length === 0 ? (
              <Badge variant="outline" className="border-success/40 text-success">
                <CircleCheck aria-hidden /> Scan clean
              </Badge>
            ) : (
              <>
                {blocks > 0 && (
                  <Badge variant="outline" className="border-destructive/40 text-destructive">
                    <ShieldAlert aria-hidden /> {blocks} blocking
                  </Badge>
                )}
                {warns > 0 && (
                  <Badge variant="outline" className="border-warning/40 text-warning">
                    <TriangleAlert aria-hidden /> {warns} {warns === 1 ? "warning" : "warnings"}
                  </Badge>
                )}
              </>
            )}
            {v.pricing.model !== "free" && <Badge variant="secondary">Paid</Badge>}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm">{v.description}</p>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Tools it asks for</span>
            <div className="flex flex-wrap gap-1.5">
              {v.requiredPermissions.length === 0 ? (
                <span className="text-sm text-muted-foreground">None</span>
              ) : (
                v.requiredPermissions.map((p) => (
                  <Badge key={p} variant="outline">
                    <Wrench aria-hidden /> {p}
                  </Badge>
                ))
              )}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">Capabilities</span>
            {v.capabilities.length === 0 ? (
              <span className="text-sm text-muted-foreground">None listed</span>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {v.capabilities.map((c) => (
                  <li key={c} className="flex gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    {c}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {v.findings.length > 0 && (
          <div className="flex flex-col gap-2">
            {v.findings.map((f, i) => (
              <Alert key={i} variant={f.severity === "block" ? "destructive" : "default"} className={f.severity === "warn" ? "border-warning/30 bg-warning/5" : undefined}>
                {f.severity === "block" ? <ShieldAlert aria-hidden /> : <TriangleAlert className="text-warning" aria-hidden />}
                <AlertTitle>{f.message}</AlertTitle>
                <AlertDescription>
                  <code className="font-mono text-xs">{f.field}</code>
                </AlertDescription>
              </Alert>
            ))}
          </div>
        )}

        {/* The texts the model receives: what a reviewer most needs to read. */}
        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">Instructions to the model ({v.template.role})</span>
          <pre className="max-h-56 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">{v.template.systemInstructions}</pre>
        </div>

        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="group -ml-2 text-muted-foreground">
              <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" aria-hidden />
              Full package
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
              {JSON.stringify({ ...v, findings: undefined, id: undefined, status: undefined }, null, 2)}
            </pre>
          </CollapsibleContent>
        </Collapsible>

        <Field>
          <FieldLabel htmlFor={`notes-${v.id}`}>Notes for the publisher</FieldLabel>
          <Textarea id={`notes-${v.id}`} placeholder="Required to reject: say what to change." value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </CardContent>
      <CardFooter className="justify-end gap-2 border-t pt-6">
        <Button variant="outline" disabled={busy !== null || !notes.trim()} onClick={() => onDecide("reject", notes)}>
          {busy === `${v.id}:reject` ? <Spinner /> : <X aria-hidden />} Reject
        </Button>
        <Button disabled={busy !== null || blocks > 0} onClick={() => onDecide("approve", notes)}>
          {busy === `${v.id}:approve` ? <Spinner /> : <Check aria-hidden />} Approve
        </Button>
      </CardFooter>
    </Card>
  );
}

/** One open report: what was reported, and suspending the listing or resolving the report. */
function ReportCard({ r, busy, onSuspend, onResolve }: { r: Report; busy: string | null; onSuspend: (reason: string) => void; onResolve: (resolution: string) => void }) {
  const [note, setNote] = useState("");
  const serious = r.reason === "malicious" || r.reason === "data_exfiltration";
  return (
    <Card>
      <CardHeader className="flex flex-row items-start gap-4">
        <span className={serious ? "flex size-11 shrink-0 items-center justify-center rounded-md bg-destructive/10 text-destructive" : "flex size-11 shrink-0 items-center justify-center rounded-md bg-warning/10 text-warning"}>
          <Flag className="size-5" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <CardTitle>{r.listingName}</CardTitle>
          <CardDescription className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={serious ? "border-destructive/40 text-destructive" : "border-warning/40 text-warning"}>
              {label(REASONS, r.reason)}
            </Badge>
            reported {timeAgo(r.createdAt)}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <blockquote className="border-l-2 pl-4 text-sm whitespace-pre-wrap text-muted-foreground">{r.details || "No details given."}</blockquote>
        <Field>
          <FieldLabel htmlFor={`report-${r.id}`}>What was done</FieldLabel>
          <Input id={`report-${r.id}`} placeholder="Checked the template; no data leaves the employee." value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </CardContent>
      <CardFooter className="justify-end gap-2 border-t pt-6">
        <Button variant="destructive-soft" disabled={busy !== null} onClick={() => onSuspend(note || label(REASONS, r.reason))}>
          {busy === `${r.id}:suspend` ? <Spinner /> : <Ban aria-hidden />} Suspend listing
        </Button>
        <Button variant="outline" disabled={busy !== null} onClick={() => onResolve(note)}>
          {busy === `${r.id}:resolve` ? <Spinner /> : <CircleCheck aria-hidden />} Resolve
        </Button>
      </CardFooter>
    </Card>
  );
}
