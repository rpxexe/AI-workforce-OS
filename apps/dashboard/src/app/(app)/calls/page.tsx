"use client";

import { Suspense } from "react";
import { BroadcastList } from "@/components/broadcasts/broadcast-list";
import { CallLists } from "@/components/calls/call-lists";
import { CallsTable } from "@/components/calls/calls-table";
import { LoadingState, PageHeader } from "@/components/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePageTab } from "@/lib/tabs";
import { withWorkspace } from "@/lib/workspace";

export default withWorkspace(function CallsPage({ workspace }) {
  const [tab, setTab] = usePageTab("/calls");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Calls"
        description={`Every phone call your AI employees in the ${workspace.name} workspace took or made, with recordings and transcripts.`}
      />
      <Tabs value={tab} onValueChange={setTab} className="gap-6">
        <TabsList>
          <TabsTrigger value="calls">Calls</TabsTrigger>
          <TabsTrigger value="lists">Call lists</TabsTrigger>
          <TabsTrigger value="broadcasts">Broadcasts</TabsTrigger>
        </TabsList>
        <TabsContent value="calls">
          {/* The table reads ?employeeId= with useSearchParams, which needs a Suspense boundary to prerender. */}
          <Suspense fallback={<LoadingState />}>
            <CallsTable workspaceId={workspace.id} />
          </Suspense>
        </TabsContent>
        <TabsContent value="lists">
          <CallLists workspaceId={workspace.id} />
        </TabsContent>
        <TabsContent value="broadcasts">
          <BroadcastList workspaceId={workspace.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
});
