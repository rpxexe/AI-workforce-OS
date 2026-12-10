"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { Voices } from "@/components/settings/voices";
import { PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { withWorkspace } from "@/lib/workspace";

export default withWorkspace(function VoicesPage({ workspace }) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Voices" description="Clone a voice on ElevenLabs and give it to your AI employees.">
        <Button variant="outline" size="sm" asChild>
          <Link href="/settings?section=ai-providers" scroll={false}>
            <ChevronLeft /> Settings
          </Link>
        </Button>
      </PageHeader>
      <Voices workspaceId={workspace.id} />
    </div>
  );
});
