"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { SpeechTest } from "@/components/settings/speech-test";
import { PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { withWorkspace } from "@/lib/workspace";

export default withWorkspace(function SpeechTestPage({ workspace }) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Speech to text comparison" description="Run one recording through several providers and compare accuracy, speed and cost.">
        <Button variant="outline" size="sm" asChild>
          <Link href="/settings?section=ai-providers" scroll={false}>
            <ChevronLeft /> Settings
          </Link>
        </Button>
      </PageHeader>
      <SpeechTest workspaceId={workspace.id} />
    </div>
  );
});
