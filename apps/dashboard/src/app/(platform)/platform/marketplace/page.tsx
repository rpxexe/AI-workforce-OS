"use client";

import { MarketplaceReview } from "@/components/platform/marketplace-review";
import { PageHeader } from "@/components/states";

export default function PlatformMarketplacePage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Marketplace review" description="Submitted versions, abuse and security reports, and suspended listings across every organization." />
      <MarketplaceReview />
    </div>
  );
}
