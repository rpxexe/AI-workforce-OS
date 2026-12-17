"use client";

import { MARKETPLACE_CATEGORIES, MARKETPLACE_INDUSTRIES, PROVIDER_TYPE_LABELS, type ListingDetail, type ProviderType } from "@workforce/shared";
import { ArrowLeft, Flag, Star } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { formatDate } from "@/components/employees/meta";
import { InstallSheet } from "@/components/marketplace/install";
import { errorText, installsLabel, priceLabel, Rating } from "@/components/marketplace/meta";
import { SAMPLE_VERSION } from "@/components/marketplace/samples";
import { Markdown } from "@/components/markdown";
import { ErrorState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE: ListingDetail = {
  id: "sample",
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
  latest: SAMPLE_VERSION,
  history: [SAMPLE_VERSION],
  reviews: [],
  installed: false,
  connectedIntegrations: [],
};

const REPORT_REASONS = {
  malicious: "Malicious behavior",
  data_exfiltration: "Sends data where it should not",
  misleading: "Misleading description",
  offensive: "Offensive content",
  broken: "Does not work",
  other: "Something else",
} as const;

function ReviewForm({ listingId, onDone }: { listingId: string; onDone: () => void }) {
  const api = useApi();
  const [rating, setRating] = useState("5");
  const [body, setBody] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <ToggleGroup type="single" value={rating} onValueChange={(v) => v && setRating(v)} aria-label="Rating" className="w-fit">
        {["1", "2", "3", "4", "5"].map((n) => (
          <ToggleGroupItem key={n} value={n} aria-label={`${n} of 5 stars`} className="data-[state=on]:bg-transparent">
            <Star aria-hidden className={Number(n) <= Number(rating) ? "size-5 fill-warning text-warning" : "size-5 text-muted-foreground"} />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Textarea placeholder="What worked, what did not" value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} />
      <div>
        <Button
          variant="outline"
          onClick={() => api(`/marketplace/listings/${listingId}/reviews`, { method: "POST", body: { rating: Number(rating), body }, toast: "Review saved" }).then(onDone, () => undefined)}
        >
          Save review
        </Button>
      </div>
    </div>
  );
}

function ReportDialog({ listingId, open, onOpenChange }: { listingId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const api = useApi();
  const [reason, setReason] = useState<keyof typeof REPORT_REASONS>("malicious");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string>();
  const send = async () => {
    try {
      await api(`/marketplace/listings/${listingId}/reports`, { method: "POST", body: { reason, details }, toast: "Reported to the platform team" });
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report this listing</DialogTitle>
          <DialogDescription>The platform team reviews every report and can suspend the listing.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="report-reason">Reason</FieldLabel>
          <Select value={reason} onValueChange={(v) => setReason(v as keyof typeof REPORT_REASONS)}>
            <SelectTrigger id="report-reason" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(REPORT_REASONS).map(([k, label]) => (
                <SelectItem key={k} value={k}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="report-details">Details</FieldLabel>
          <Textarea id="report-details" value={details} maxLength={2000} onChange={(e) => setDetails(e.target.value)} />
        </Field>
        {error && <FieldError>{error.replace(/^details: /, "")}</FieldError>}
        <DialogFooter>
          <Button variant="destructive" onClick={send}>
            Send report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default withWorkspace(function ListingPage({ workspace }) {
  const { id } = useParams<{ id: string }>();
  const isAdmin = useIsAdmin();
  const { data: listing, error, reload } = useApiQuery<ListingDetail>(`/marketplace/listings/${id}`);
  const [installing, setInstalling] = useState(false);
  const [reporting, setReporting] = useState(false);
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  const data = listing ?? SAMPLE;
  const v = data.latest;

  return (
    <>
      <Skullet loading={!listing} id="marketplace-listing" label="Loading the template">
        <div className="flex flex-col gap-6">
          <div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/marketplace">
                <ArrowLeft />
                Marketplace
              </Link>
            </Button>
          </div>
          <PageHeader title={data.name} description={`by ${data.publisher} · version ${data.version} · ${priceLabel(data.pricing)} · ${installsLabel(data.installs)}`}>
            <Button variant="ghost" onClick={() => setReporting(true)}>
              <Flag />
              Report
            </Button>
            {isAdmin && <Button onClick={() => setInstalling(true)}>{data.installed ? "Install again" : "Install"}</Button>}
          </PageHeader>

          <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
            <div className="flex min-w-0 flex-col gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>About</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                  <p className="text-sm">{data.description}</p>
                  {v.documentation && <Markdown>{v.documentation}</Markdown>}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Reviews</CardTitle>
                  <Rating rating={data.rating} count={data.ratingCount} />
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                  {data.reviews.length === 0 && <p className="text-sm text-muted-foreground">No reviews yet.</p>}
                  {data.reviews.map((r, i) => (
                    <div key={i} className="flex flex-col gap-1 border-b pb-3 last:border-0">
                      <span className="flex items-center gap-0.5" aria-label={`${r.rating} of 5 stars`}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star key={n} aria-hidden className={n <= r.rating ? "size-4 fill-warning text-warning" : "size-4 text-muted-foreground"} />
                        ))}
                        {r.mine && <Badge variant="secondary" className="ml-2">Yours</Badge>}
                      </span>
                      {r.body && <p className="text-sm">{r.body}</p>}
                      <span className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</span>
                    </div>
                  ))}
                  {isAdmin && data.installed && <ReviewForm listingId={data.id} onDone={reload} />}
                </CardContent>
              </Card>
            </div>

            <div className="flex flex-col gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>Details</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-4 text-sm">
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="secondary">{MARKETPLACE_CATEGORIES[data.category]}</Badge>
                    <Badge variant="outline">{MARKETPLACE_INDUSTRIES[data.industry]}</Badge>
                  </div>
                  {v.capabilities.length > 0 && (
                    <div>
                      <p className="font-medium">Capabilities</p>
                      <ul className="list-disc pl-5 text-muted-foreground">
                        {v.capabilities.map((c) => (
                          <li key={c}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div>
                    <p className="font-medium">Tools it asks for</p>
                    <p className="text-muted-foreground">{v.requiredPermissions.join(", ") || "None"}</p>
                  </div>
                  <div>
                    <p className="font-medium">Integrations</p>
                    <p className="text-muted-foreground">{v.requiredIntegrations.map((t) => PROVIDER_TYPE_LABELS[t as ProviderType]).join(", ") || "None"}</p>
                  </div>
                  {v.configSchema.length > 0 && (
                    <div>
                      <p className="font-medium">Settings you fill in</p>
                      <p className="text-muted-foreground">{v.configSchema.map((f) => f.label).join(", ")}</p>
                    </div>
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Versions</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 text-sm">
                  {data.history.map((h) => (
                    <div key={h.id}>
                      <p className="font-medium">
                        {h.version} <span className="font-normal text-muted-foreground">· {formatDate(h.createdAt)}</span>
                      </p>
                      {h.changelog && <p className="whitespace-pre-wrap text-muted-foreground">{h.changelog}</p>}
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </Skullet>
      {isAdmin && listing && <InstallSheet listing={listing} workspaceId={workspace.id} open={installing} onOpenChange={setInstalling} />}
      <ReportDialog listingId={data.id} open={reporting} onOpenChange={setReporting} />
    </>
  );
});
