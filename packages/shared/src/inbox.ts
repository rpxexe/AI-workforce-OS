// Human + AI collaboration: handoff states and triggers, the agents' inbox, the AI Copilot, handoff analytics.
import { z } from "zod";
import { WHATSAPP_MEDIA_KINDS } from "./tool.ts";
import type { ConversationMessage, MessageWindow } from "./conversation.ts";
import type { MessageSource } from "./knowledge.ts";
import type { ConversationInsight } from "./insights.ts";
import type { CallTransferRecord } from "./voice.ts";

export const CONVERSATION_STATUSES = ["AI_ACTIVE", "WAITING_FOR_HUMAN", "HUMAN_ACTIVE", "RESOLVED", "REOPENED"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];
/** The AI answers only in these; in the others a person has the conversation. */
export const AI_ANSWERS: readonly ConversationStatus[] = ["AI_ACTIVE", "REOPENED"];

export const CONVERSATION_STATUS_LABELS: Record<ConversationStatus, string> = {
  AI_ACTIVE: "AI active",
  WAITING_FOR_HUMAN: "Waiting for human",
  HUMAN_ACTIVE: "Human active",
  RESOLVED: "Resolved",
  REOPENED: "Reopened",
};

export const HANDOFF_TRIGGERS = [
  "customer_request",
  "low_confidence",
  "policy_risk",
  "repeated_failure",
  "high_value_customer",
  "workflow_condition",
  "tool_failure",
  /** A person took over or assigned it from the inbox. */
  "agent",
  /** A bridge call nobody took, on a number whose fallback is a callback message. */
  "missed_call",
] as const;
export type HandoffTrigger = (typeof HANDOFF_TRIGGERS)[number];

export const HANDOFF_TRIGGER_LABELS: Record<HandoffTrigger, string> = {
  customer_request: "Customer asked for a person",
  low_confidence: "Low confidence",
  policy_risk: "Policy risk",
  repeated_failure: "Repeated failure",
  high_value_customer: "High-value customer",
  workflow_condition: "Configured condition",
  tool_failure: "Tool failure",
  agent: "Taken over by an agent",
  missed_call: "Missed call: call back",
};

/** Inbox views: queue = waiting with no one assigned; mine = assigned to the caller and still open. */
export const INBOX_VIEWS = ["queue", "mine", "waiting", "human_active", "ai_active", "reopened", "resolved", "all"] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

/** ?view= and ?employeeId=, then ?limit= rows and ?cursor= from the last page's nextCursor (only valid for the same view and employee). */
export const inboxQuerySchema = z.object({
  view: z.enum(INBOX_VIEWS).default("queue"),
  employeeId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).max(1000).optional(),
  // The page before a page (its prevCursor), or the last page; one of cursor, before and last.
  before: z.string().min(1).max(1000).optional(),
  last: z.literal("1").optional(),
  /** Search: customer name, customer id (email, phone) or title, ignoring case. */
  q: z.string().trim().min(1).max(100).optional(),
  /** Comma-separated: only these conversations, if they are still in the view (no paging). Refreshes rows a live event named. */
  ids: z
    .string()
    .max(4000)
    .transform((v) => v.split(",").filter(Boolean))
    .pipe(z.array(z.string().min(1).max(100)).min(1).max(100))
    .optional(),
});

/** ?employeeId= for the counts: every view counted at once. */
export const inboxCountsQuerySchema = z.object({ employeeId: z.string().min(1).optional() });

/** What an agent can do to a conversation from the inbox. */
export const conversationActionSchema = z.discriminatedUnion("action", [
  /** Assign to the caller and answer as a person from now on. */
  z.object({ action: z.literal("take_over") }),
  /** Assign to someone (a user id), or back to the unassigned queue with null. Hands off an AI conversation. */
  z.object({ action: z.literal("assign"), userId: z.string().min(1).max(100).nullable() }),
  /** Hand the conversation back to the AI, which answers the customer's next message. */
  z.object({ action: z.literal("return_to_ai") }),
  z.object({ action: z.literal("resolve") }),
  z.object({ action: z.literal("reopen") }),
]);
export type ConversationAction = z.infer<typeof conversationActionSchema>;

/** A file a person sends on WhatsApp: WhatsApp fetches it from its public https link. */
export const agentMediaSchema = z.object({
  url: z.url({ protocol: /^https$/, error: "Use a public https link" }).max(2000),
  kind: z.enum(WHATSAPP_MEDIA_KINDS).default("document"),
  filename: z.string().trim().min(1).max(200).optional(),
});

export type AgentMedia = z.output<typeof agentMediaSchema>;

export const agentMessageSchema = z.object({
  /** May be empty when a file is sent: it is then the file's caption. */
  text: z.string().trim().max(4000).default(""),
  media: agentMediaSchema.optional(),
  /** The Copilot suggestion the message started from, if any. */
  suggestionId: z.string().min(1).optional(),
  /** The agent's name, shown to the customer in the web chat widget. */
  name: z.string().trim().max(80).optional(),
}).refine((m) => m.text || m.media, { message: "Write a message", path: ["text"] });

export const analyticsQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

// ---- API responses (dates are ISO strings) ----

export type HandoffRecord = {
  id: string;
  trigger: HandoffTrigger;
  reason: string;
  assignedTo: string | null;
  requestedAt: string;
  acceptedAt: string | null;
  firstResponseAt: string | null;
  endedAt: string | null;
  outcome: "resolved" | "returned_to_ai" | null;
};

export type InboxItem = {
  id: string;
  title: string;
  channel: string;
  /** Set when the conversation came through a public demo link. */
  demoLink?: { label: string } | null;
  status: ConversationStatus;
  assignedTo: string | null;
  employee: { id: string; name: string };
  customer: { id: string; externalId: string; name: string | null } | null;
  lastMessage: Pick<ConversationMessage, "role" | "content" | "createdAt"> | null;
  /** The open handoff, if the conversation is with people. */
  handoff: Pick<HandoffRecord, "trigger" | "reason" | "requestedAt"> | null;
  updatedAt: string;
  /** Not resolved, and the customer wrote or it was handed off since the caller last opened it. */
  unread: boolean;
  /** Web chat: the visitor has the widget open until about this time (renewed while they stay); null otherwise. */
  customerOnlineUntil: string | null;
};

/** One page of a view (the queue oldest first, the others newest first); nextCursor null ends it. Counts: GET …/inbox/counts. */
export type InboxPage = { data: InboxItem[]; nextCursor: string | null; prevCursor: string | null };
export type InboxCounts = Record<InboxView, number>;



export type Citation = MessageSource & { excerpt: string };

export type CopilotSuggestion = {
  id: string;
  reply: string;
  summary: string;
  nextAction: string;
  memory: { key: string; value: string }[];
  citations: Citation[];
  requestedBy: string;
  usedInMessageId: string | null;
  createdAt: string;
};

export type InboxConversation = Omit<InboxItem, "lastMessage" | "handoff" | "unread" | "customerOnlineUntil"> & MessageWindow & {
  handoffs: HandoffRecord[];
  /** Newest first. */
  suggestions: CopilotSuggestion[];
  /** Phone calls only: live transfers to a person. */
  transfers: CallTransferRecord[];
  /** Whether an agent's message can reach the customer on this channel (not on voice or workflow conversations). */
  canReply: boolean;
  /** Voice only: the call came from a browser (Test call or the widget's Call button), so there is no number to call back. */
  browserCall: boolean;
  /** Language, sentiment, intent, entities, resolution and escalation, worked out from the messages (Phase 15). */
  insight: ConversationInsight;
};

/** Durations are milliseconds; null when nothing was measured. */
export type DurationStats = { count: number; average: number | null; median: number | null; p90: number | null };

/** Reply-speed band edges in ms: AI replies take seconds, people take minutes. */
export const REPLY_BANDS = { ai: [5_000, 15_000, 60_000], human: [60_000, 300_000, 900_000] } as const;

export type HandoffAnalytics = {
  days: number;
  conversations: number;
  handoffs: number;
  /** Share of active conversations (a message in the period) handed to people at least once, 0..1. */
  handoffRate: number | null;
  /** The same rate over the period of equal length just before this one. */
  previousHandoffRate: number | null;
  byTrigger: { trigger: HandoffTrigger; count: number }[];
  outcomes: { resolved: number; returnedToAi: number; open: number };
  /** Now, whatever the period. */
  open: { queue: number; assigned: number; humanActive: number };
  /** Requested -> a person took it over. */
  timeToAccept: DurationStats;
  /** Requested -> a person's first message. */
  timeToFirstResponse: DurationStats;
  /** Requested -> resolved by people. */
  timeToResolve: DurationStats;
  /** Customer message -> the next reply, by who replied. */
  replyTime: { ai: DurationStats; human: DurationStats };
  /** The same medians over the period of equal length just before this one; null when nothing was measured. */
  previousReplyMedian: { ai: number | null; human: number | null };
  /** Replies per speed band, fastest first: below REPLY_BANDS[side][0], between each pair, and at or above the last. */
  replyBands: { ai: number[]; human: number[] };
  byAgent: { agentId: string; handoffs: number; resolved: number; firstResponse: DurationStats }[];
  suggestions: { total: number; used: number };
  /**
   * One row per UTC day of the period, oldest first: conversations started, handoffs requested, handoffs resolved by people,
   * conversations with a message (`active`) and distinct conversations handed off.
   */
  daily: {
    date: string;
    conversations: number;
    handoffs: number;
    resolved: number;
    active: number;
    handedOff: number;
  }[];
  /**
   * 7-day weeks counted back from now, oldest first: distinct conversations with a message and distinct conversations
   * handed off, each counted once per week (summing `daily` would count a conversation once per day).
   */
  weekly: { from: string; to: string; active: number; handedOff: number }[];
};

/**
 * What the dashboard's live stream (GET /workspaces/:workspaceId/events) sends. `handoff` with `reminder`
 * repeats an unanswered handoff after the employee's reminder time; `inbox_changed` asks for fresh counts;
 * `conversation_updated` says a conversation has new messages or changed state (fetch it to see what);
 * `customer_presence` says a web chat visitor has the widget open until `until`.
 */
export type LiveEvent =
  | { type: "handoff"; conversationId: string; employeeName: string; reason: string; reminder: boolean; waitingMinutes: number }
  | { type: "customer_message"; conversationId: string; assignedTo: string | null; preview: string }
  | { type: "assigned"; conversationId: string; assignedTo: string; by: string }
  | { type: "inbox_changed" }
  | { type: "conversation_updated"; conversationId: string }
  | { type: "customer_presence"; conversationId: string; until: string };

/** An agent typing a reply; the name is shown to the customer in the web chat widget. */
export const agentTypingSchema = z.object({ name: z.string().trim().max(80) });
