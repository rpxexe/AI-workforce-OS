"use client";

import type { PublisherListing } from "@workforce/shared";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { PublishForm } from "@/components/marketplace/publish-form";
import { SAMPLE_PUBLISHED } from "@/components/marketplace/samples";
import { ErrorState, PageHeader } from "@/components/states";
import { useApiQuery } from "@/lib/api";
import { withWorkspace } from "@/lib/workspace";

const Publish = withWorkspace(function Publish({ workspace }) {
  const listingId = useSearchParams().get("listing");
  const { data, error, reload } = useApiQuery<PublisherListing[]>(listingId ? "/marketplace/publisher/listings" : null);
  if (!listingId) return <PublishForm workspaceId={workspace.id} />;
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  const listing = data?.find((l) => l.id === listingId);
  if (data && !listing) return <ErrorState message="Listing not found" />;
  return (
    <Skullet data={listing} sample={SAMPLE_PUBLISHED} id="marketplace-publish" label="Loading the listing">
      {(listing) => <PublishForm key={listing.id} workspaceId={workspace.id} listing={listing} />}
    </Skullet>
  );
});

export default function PublishPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Publish to the marketplace" description="Submitted versions are scanned automatically, then reviewed by the platform team before they are listed." />
      <Suspense>
        <Publish />
      </Suspense>
    </div>
  );
}
