import { CONVERSATION_STATUS_LABELS, type ConversationStatus } from "@workforce/shared";
import { Bot, ClipboardCheck, Code, FlaskConical, Mail, MessageCircle, MessageSquareText, MessagesSquare, Phone, Workflow, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const STATUS_DOTS: Record<ConversationStatus, string> = {
  AI_ACTIVE: "bg-info",
  WAITING_FOR_HUMAN: "bg-warning",
  HUMAN_ACTIVE: "bg-success",
  RESOLVED: "bg-muted-foreground/40",
  REOPENED: "bg-chart-3",
};

/** The dot is decoration; the label carries the state. */
export function ConversationStatusBadge({ status }: { status: ConversationStatus }) {
  return (
    <Badge variant="outline" className="gap-1.5 font-normal">
      <span className={cn("size-1.5 rounded-full", STATUS_DOTS[status])} aria-hidden />
      {CONVERSATION_STATUS_LABELS[status]}
    </Badge>
  );
}

export const CHANNEL_LABELS: Record<string, string> = {
  test: "Test chat",
  api: "API",
  web_chat: "Web chat",
  whatsapp: "WhatsApp",
  email: "Email",
  sms: "SMS",
  voice: "Phone call",
  workflow: "Workflow",
  evaluation: "Regression test",
};

/** One icon per channel, as the landing page's inbox shows them. */
export const CHANNEL_ICONS: Record<string, LucideIcon> = {
  test: FlaskConical,
  api: Code,
  web_chat: MessagesSquare,
  whatsapp: MessageCircle,
  email: Mail,
  sms: MessageSquareText,
  voice: Phone,
  workflow: Workflow,
  evaluation: ClipboardCheck,
};

export const channelIcon = (channel: string) => CHANNEL_ICONS[channel] ?? Bot;

/** "Priya Shah" -> "PS"; "priya@example.com" -> "P". */
export const initials = (name: string) =>
  (name.includes("@") ? name[0]! : name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2)).toUpperCase();

/** "45 s", "12 min", "3 h 5 min", "2 d 4 h". */
export function formatDuration(ms: number | null) {
  if (ms === null) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** "3 min ago", from an ISO date. */
export const timeAgo = (iso: string, now = Date.now()) => {
  const ms = now - new Date(iso).getTime();
  return ms < 45_000 ? "just now" : `${formatDuration(ms)} ago`;
};
