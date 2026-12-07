import { MessagesSquare } from "lucide-react";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

/** The right pane before a conversation is picked (desktop only: on a phone the list fills the screen). */
export default function ConversationsIndex() {
  return (
    <Empty className="flex-1 rounded-lg border bg-card shadow-sm">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <MessagesSquare aria-hidden />
        </EmptyMedia>
        <EmptyTitle>Pick a conversation</EmptyTitle>
        <EmptyDescription>
          Conversations your AI employees handed to people, and every other one. Open one to read it, take it over and answer the
          customer yourself, or ask the Copilot for a reply.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
