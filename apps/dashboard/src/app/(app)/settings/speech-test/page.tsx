"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { SpeechTest } from "@/components/settings/speech-test";
import { VoiceCompare } from "@/components/settings/voice-compare";
import { PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { withWorkspace } from "@/lib/workspace";

export default withWorkspace(function SpeechTestPage({ workspace }) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Speech comparison" description="Run one recording through several speech-to-text providers, and hear one line from several voices side by side.">
        <Button variant="outline" size="sm" asChild>
          <Link href="/settings?section=ai-providers" scroll={false}>
            <ChevronLeft /> Settings
          </Link>
        </Button>
      </PageHeader>
      <SpeechTest workspaceId={workspace.id} />
      <VoiceCompare workspaceId={workspace.id} />
    </div>
  );
});
