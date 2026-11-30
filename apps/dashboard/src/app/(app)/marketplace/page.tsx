"use client";

import type { MarketplaceSettings } from "@workforce/shared";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Activity, Browse, Installed, Publishing, Review } from "@/components/marketplace/sections";
import { PageHeader } from "@/components/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApiQuery } from "@/lib/api";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";

const MarketplaceTabs = withWorkspace(function MarketplaceTabs({ workspace }) {
  const isAdmin = useIsAdmin();
  const { data: settings } = useApiQuery<MarketplaceSettings>("/marketplace/settings");
  const router = useRouter();
  const tab = useSearchParams().get("tab") ?? "browse";
  return (
    <Tabs value={tab} onValueChange={(t) => router.replace(`/marketplace?tab=${t}`)}>
      <TabsList className="max-w-full overflow-x-auto">
        <TabsTrigger value="browse">Browse</TabsTrigger>
        <TabsTrigger value="installed">Installed</TabsTrigger>
        {isAdmin && <TabsTrigger value="publishing">Publishing</TabsTrigger>}
        {settings?.reviewer && <TabsTrigger value="review">Review</TabsTrigger>}
        {isAdmin && <TabsTrigger value="activity">Activity</TabsTrigger>}
      </TabsList>
      <TabsContent value="browse">
        <Browse />
      </TabsContent>
      <TabsContent value="installed">
        <Installed workspaceId={workspace.id} isAdmin={isAdmin} />
      </TabsContent>
      {isAdmin && (
        <TabsContent value="publishing">
          <Publishing />
        </TabsContent>
      )}
      {settings?.reviewer && (
        <TabsContent value="review">
          <Review />
        </TabsContent>
      )}
      {isAdmin && (
        <TabsContent value="activity">
          <Activity />
        </TabsContent>
      )}
    </Tabs>
  );
});

export default function MarketplacePage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Marketplace" description="Install ready-made AI employees, or publish your own for other organizations." />
      {/* useSearchParams needs a Suspense boundary to prerender. */}
      <Suspense>
        <MarketplaceTabs />
      </Suspense>
    </div>
  );
}
