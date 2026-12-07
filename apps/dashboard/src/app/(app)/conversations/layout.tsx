"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import type { ReactNode } from "react";
import { ConversationList } from "@/components/inbox/conversation-list";
import { cn } from "@/lib/utils";
import { withWorkspace } from "@/lib/workspace";

const List = withWorkspace(function List({ workspace }) {
  const activeId = useSelectedLayoutSegment();
  // On a phone the list and a conversation take turns; from lg they sit side by side, like the landing page's inbox.
  return <ConversationList workspace={workspace} activeId={activeId} className={cn("overflow-hidden rounded-lg border bg-card shadow-sm", activeId ? "hidden lg:flex" : "flex")} />;
});

/** The inbox: the conversation list on the left, the open conversation (or a prompt to pick one) on the right. */
export default function ConversationsLayout({ children }: { children: ReactNode }) {
  const open = useSelectedLayoutSegment() !== null;
  return (
    // Desktop: fills what the shell leaves under its header (and any banner); each pane is its own rounded card.
    <div className="flex flex-col p-3 lg:min-h-0 lg:flex-1">
      <div className="flex flex-col gap-3 lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)] 2xl:grid-cols-[22rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <List />
        <div className={cn("min-h-0 min-w-0 flex-col lg:flex", open ? "flex" : "hidden")}>{children}</div>
      </div>
    </div>
  );
}
