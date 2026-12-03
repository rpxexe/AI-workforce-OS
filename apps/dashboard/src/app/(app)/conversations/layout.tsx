"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import type { ReactNode } from "react";
import { ConversationList } from "@/components/inbox/conversation-list";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { withWorkspace } from "@/lib/workspace";

const List = withWorkspace(function List({ workspace }) {
  const activeId = useSelectedLayoutSegment();
  // On a phone the list and a conversation take turns; from lg they sit side by side, like the landing page's inbox.
  return <ConversationList workspace={workspace} activeId={activeId} className={activeId ? "hidden lg:flex" : "flex"} />;
});

/** The inbox: the conversation list on the left, the open conversation (or a prompt to pick one) on the right. */
export default function ConversationsLayout({ children }: { children: ReactNode }) {
  const open = useSelectedLayoutSegment() !== null;
  return (
    // Desktop: like the landing page's app window, filling what the shell leaves under its header (and any banner), with no gap.
    <div data-full-bleed className="flex flex-col lg:min-h-0 lg:flex-1">
      <Card className="gap-0 overflow-hidden rounded-none border-0 py-0 shadow-none lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)] 2xl:grid-cols-[22rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <List />
        <div className={cn("min-h-0 min-w-0 flex-col lg:flex lg:border-l", open ? "flex" : "hidden")}>{children}</div>
      </Card>
    </div>
  );
}
