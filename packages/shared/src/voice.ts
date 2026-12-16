// Phone numbers and calls.
import { z } from "zod";
import { pagingQuery, type CursorPage } from "./paging.ts";
import { SENTIMENTS } from "./insights.ts";
import type { NumberHealth } from "./numbers.ts";
import { LEAD_STATUSES, postCallOverrideSchema, type LeadStatus, type Sentiment, type SentimentTrend, type VariableValue } from "./post-call.ts";

export const e164 = z.string().trim().regex(/^\+[1-9]\d{6,14}$/, "Use international format, e.g. +14155550100");
/** "{name}" is replaced with the employee's name when the call starts. */
const greeting = z.string().trim().min(1).max(300);

/** The voice session's idle and maximum call length defaults (the API's VoiceLimits); also the defaults of an employee's call settings. */
export const DEFAULT_IDLE_SEC = 15;
/** Phase C (F2): what a call's event timeline records (CallEvent.type). */
export const CALL_EVENT_TYPES = [
  "stt_final",
  "llm_first_token",
  "tts_first_audio",
  "barge_in",
  "tool_call",
  "transfer",
  "silence",
  "voicemail",
  "screener",
  "filler",
  "backchannel",
  "dtmf",
  "language",
  "noise",
  "ignored_speech",
] as const;
export type CallEventType = (typeof CALL_EVENT_TYPES)[number];

/** Phase D: one moment on a call's timeline, since the call was answered (the recording's clock). */
export type CallTimelineEvent = { type: CallEventType; offsetMs: number; data: Record<string, unknown> | null };

/** How fast the employee answered on a call: from the caller's last word to the first audio of each reply. */
export type CallLatency = { turns: number; p50Ms: number; p95Ms: number; maxMs: number };

/** Nearest-rank percentile of sorted values. */
export const percentileOf = (sorted: number[], p: number) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;

/** The response-time profile from a call's tts_first_audio events; null when the employee never answered. */
export function latencyOf(events: Pick<CallTimelineEvent, "type" | "data">[]): CallLatency | null {
  const ms = events
    .filter((e) => e.type === "tts_first_audio" && typeof e.data?.ms === "number")
    .map((e) => e.data!.ms as number)
    .sort((a, b) => a - b);
  if (ms.length === 0) return null;
  return { turns: ms.length, p50Ms: percentileOf(ms, 50), p95Ms: percentileOf(ms, 95), maxMs: ms.at(-1)! };
}
export const DEFAULT_MAX_CALL_MIN = 30;

export const DEFAULT_INBOUND_GREETING = "Hi, this is {name}. How can I help you today?";
export const DEFAULT_OUTBOUND_GREETING = "Hi, this is {name}. Is now a good time to talk?";

export const addPhoneNumberSchema = z.object({
  number: e164,
  employeeId: z.string().min(1),
  greeting: greeting.optional(),
  /** The organization's phone connection that owns the number (Phase 14); default: its default connection, else the platform's accounts. */
  connectionId: z.string().min(1).optional(),
  /** "sip": the number is on the customer's own carrier and reaches us through a SIP trunk (Twilio BYOC / Telnyx SIP connection). */
  via: z.enum(["account", "sip"]).default("account"),
});
export type AddPhoneNumber = z.infer<typeof addPhoneNumberSchema>;

// ---- Human bridge ----

/** "bridge": the organization's routing webhook says who takes each incoming call, and the call is connected to them. */
export const BRIDGE_ROUTINGS = ["ai", "bridge"] as const;
/** When nobody is bridged (webhook failed, no number, no answer): the employee answers, or a callback message (no AI). */
export const BRIDGE_FALLBACKS = ["ai", "message"] as const;
/** What a bridge call keeps: the recording, plus a per-person transcript, plus a summary. */
export const BRIDGE_AFTER_CALL = ["record", "transcript", "summary"] as const;
export type BridgeRouting = (typeof BRIDGE_ROUTINGS)[number];
export type BridgeFallback = (typeof BRIDGE_FALLBACKS)[number];
export type BridgeAfterCall = (typeof BRIDGE_AFTER_CALL)[number];

const httpsUrl = z
  .string()
  .trim()
  .max(2000)
  .url("Enter a full URL")
  .refine((u) => u.startsWith("https://"), "The routing webhook must use https");

/** The owner's metadata, returned unchanged in webhooks: a JSON object of at most 4 KB. */
export const callMetadata = z
  .record(z.string(), z.unknown())
  .refine((m) => JSON.stringify(m).length <= 4096, "Metadata can be at most 4 KB of JSON");

/** `greeting: null` goes back to the default, which is said in the employee's language. Omitted fields stay as they are. */
export const updatePhoneNumberSchema = z.object({
  greeting: greeting.nullable().optional(),
  routing: z.enum(BRIDGE_ROUTINGS).optional(),
  routingUrl: httpsUrl.nullable().optional(),
  bridgeFallback: z.enum(BRIDGE_FALLBACKS).optional(),
  bridgeAfterCall: z.enum(BRIDGE_AFTER_CALL).optional(),
});
export type UpdatePhoneNumber = z.infer<typeof updatePhoneNumberSchema>;

export const placeCallSchema = z.object({
  to: e164,
  /** One of the employee's numbers; defaults to its first. */
  phoneNumberId: z.string().min(1).optional(),
  greeting: greeting.optional(),
  /** The lead's details for this call (call lists): sent to delegated agents as call context, remembered on the customer. */
  context: z
    .record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), z.string().trim().max(200))
    .refine((c) => Object.keys(c).length <= 10, "At most 10 context fields")
    .optional(),
  /** Returned unchanged in call.completed and post-call deliveries. */
  metadata: callMetadata.optional(),
  /** Phase B: this call's variables, destinations and summary language. */
  postCall: postCallOverrideSchema.optional(),
});
export type PlaceCall = z.infer<typeof placeCallSchema>;

/** Click-to-call: rings the salesperson first, then the lead, from one of the workspace's numbers. */
export const bridgeCallSchema = z.object({
  phoneNumberId: z.string().min(1),
  salesperson: e164,
  lead: e164,
  salespersonId: z.string().trim().min(1).max(100).optional(),
  metadata: callMetadata.optional(),
  postCall: postCallOverrideSchema.optional(),
});
export type BridgeCall = z.infer<typeof bridgeCallSchema>;

/** What the routing webhook answered: shown on the call and by the number's "Send test". */
export type RoutingOutcome = { outcome: "bridge" | "no_number" | "error" | "timeout"; latencyMs: number; status?: number; fallback?: BridgeFallback };

// ---- API responses (dates are ISO strings) ----

export type PhoneNumberInfo = {
  id: string;
  number: string;
  /** The telephony provider carrying it (twilio, telnyx, plivo, exotel, vonage, ...). */
  provider: string;
  employeeId: string;
  greeting: string;
  createdAt: string;
  via: "account" | "sip";
  /** SIP numbers take and place calls only once verified; account numbers are always true. */
  verified: boolean;
  /** SIP numbers: when the open verification window ends. */
  verifyExpiresAt?: string;
  /** SIP numbers: what to point the trunk at. */
  sipUrls?: { voiceUrl: string; statusUrl: string };
  routing: BridgeRouting;
  routingUrl: string | null;
  bridgeFallback: BridgeFallback;
  bridgeAfterCall: BridgeAfterCall;
  /** A routing secret exists (it is shown only once, when made). */
  hasRoutingSecret: boolean;
  /** Only in the list: how well its recent calls get answered. */
  health?: NumberHealth;
  /** Only in the answer that made it (turning the bridge on): the routing secret, shown once. */
  routingSecret?: string;
};

export type CallStatus = "QUEUED" | "RINGING" | "IN_PROGRESS" | "COMPLETED" | "BUSY" | "NO_ANSWER" | "FAILED" | "CANCELED";

export type CallSummary = {
  id: string;
  employeeId: string;
  direction: "INBOUND" | "OUTBOUND";
  status: CallStatus;
  from: string;
  to: string;
  conversationId: string | null;
  customerId: string | null;
  error: string | null;
  createdAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSec: number | null;
  /** The call's audio was recorded: GET .../calls/:callId/recording plays it. */
  recorded: boolean;
  employeeName: string;
  /** The customer's name from their profile, when known. */
  customerName: string | null;
  /** The call list that placed it. */
  callListId: string | null;
  /** "bridge": connected to a person by the human bridge. */
  mode: "ai" | "bridge";
  /** Phase B: set once the call is analyzed. */
  leadStatus: LeadStatus | null;
  sentiment: Sentiment | null;
};

export const CALL_STATUSES = ["QUEUED", "RINGING", "IN_PROGRESS", "COMPLETED", "BUSY", "NO_ANSWER", "FAILED", "CANCELED"] as const satisfies readonly CallStatus[];

/** The call log's filters: `GET .../calls` (with paging) and `GET .../calls/export` (CSV). */
export const callFiltersQuery = z.object({
  employeeId: z.string().min(1).optional(),
  direction: z.enum(["INBOUND", "OUTBOUND"]).optional(),
  status: z.enum(CALL_STATUSES).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  /** Part of the caller's or the called number. */
  q: z.string().trim().max(40).optional(),
  callListId: z.string().min(1).optional(),
  mode: z.enum(["ai", "bridge"]).optional(),
  /** Phase D: what the post-call analysis found. "callback" finds the leads who asked to be called back. */
  leadStatus: z.enum(LEAD_STATUSES).optional(),
  sentiment: z.enum(SENTIMENTS).optional(),
  /** "true": calls handed to a person by a live transfer. */
  transferred: z.literal("true").optional(),
  /** Talk time in seconds, inclusive. */
  minSec: z.coerce.number().int().min(0).max(86_400).optional(),
  maxSec: z.coerce.number().int().min(0).max(86_400).optional(),
  /** An extracted variable's value, as "key=value" (the value as text: 3, true and three all match as written). */
  variable: z.string().trim().max(200).regex(/^[A-Za-z0-9_.-]{1,60}=.+$/, "Write it as name=value").optional(),
  /** The automatic quality score: "failed" when any evaluation of the call's conversation failed, "passed" when none did. */
  quality: z.enum(["passed", "failed"]).optional(),
});
export type CallFilters = z.infer<typeof callFiltersQuery>;

/** Filters and cursor paging of `GET /workspaces/:workspaceId/calls`, newest first. */
export const listCallsQuery = callFiltersQuery.extend(pagingQuery);
export type ListCallsQuery = z.infer<typeof listCallsQuery>;

/** The calls page's filter controls a saved view keeps ("range" is relative: today, 7 or 30 days). */
export const CALL_VIEW_KEYS = ["employeeId", "direction", "mode", "status", "range", "q", "leadStatus", "sentiment", "transferred", "minSec", "maxSec", "variable", "quality"] as const;
/** A workspace's saved call-log view: a name and the filters it applies. */
export const savedCallViewSchema = z.object({
  name: z.string().trim().min(1).max(60),
  filters: z.partialRecord(z.enum(CALL_VIEW_KEYS), z.string().max(200)),
});
export type SavedCallViewInput = z.infer<typeof savedCallViewSchema>;
export type SavedCallView = SavedCallViewInput & { id: string; createdBy: string; createdAt: string };
export type CallPage = CursorPage<CallSummary>;

/** Whether an employee records its phone calls (callers hear that they are recorded). */
export const callRecordingSettingSchema = z.object({ enabled: z.boolean() });
export type CallRecordingSetting = z.infer<typeof callRecordingSettingSchema>;

/** An employee's uploaded background loop for calls (ambient "custom"); `seconds` is null when none is uploaded. */
export type AmbientAudio = { seconds: number | null };
/** Largest WAV file accepted as a background loop. */
export const AMBIENT_MAX_BYTES = 2 * 1024 * 1024;

/** One live transfer of a call to a person after a handoff (the audit log). */
export type CallTransferRecord = {
  id: string;
  callId: string;
  to: string;
  status: "INITIATED" | "COMPLETED" | "NO_ANSWER" | "BUSY" | "CANCELED" | "FAILED";
  error: string | null;
  talkSec: number | null;
  /** The owner's id for the person (human bridge). */
  salespersonId: string | null;
  createdAt: string;
  endedAt: string | null;
};

export const toTransferRecord = (t: { id: string; callId: string; to: string; status: CallTransferRecord["status"]; error: string | null; talkSec: number | null; salespersonId?: string | null; createdAt: Date; endedAt: Date | null }): CallTransferRecord => ({
  id: t.id,
  callId: t.callId,
  to: t.to,
  status: t.status,
  error: t.error,
  talkSec: t.talkSec,
  salespersonId: t.salespersonId ?? null,
  createdAt: t.createdAt.toISOString(),
  endedAt: t.endedAt?.toISOString() ?? null,
});

export type CallDetail = CallSummary & {
  transfers: CallTransferRecord[];
  employeeVersion: number;
  participants: { role: "CUSTOMER" | "EMPLOYEE" | "AGENT" | "SALESPERSON"; phoneNumber: string | null; customerId: string | null; employeeId: string | null }[];
  /** AGENT: a person who took the call over. SALESPERSON: the person a bridge call connected to. */
  transcript: { speaker: "CUSTOMER" | "EMPLOYEE" | "AGENT" | "SALESPERSON"; text: string; offsetMs: number; interrupted: boolean }[];
  /** What the call was about, when a summary was made. */
  summary: string | null;
  /** Phase B: how the caller's mood moved, and the employee's variables as taken from the call. */
  sentimentTrend: SentimentTrend | null;
  variables: Record<string, VariableValue> | null;
  /** When the post-call analysis finished; null while it is pending (or for calls before Phase B). */
  analyzedAt: string | null;
  analysisError: string | null;
  /** Bridge calls: what the routing webhook answered. */
  routing: RoutingOutcome | null;
  /** Bridge calls: the owner's metadata. */
  metadata: Record<string, unknown> | null;
  /** 2: the recording has one person per channel (left: the first leg, right: the dialed person). */
  recordingChannels: number | null;
  /** Phase D: the call's timeline (written when the call ends; empty for calls before Phase C). */
  events: CallTimelineEvent[];
  latency: CallLatency | null;
  /** The latest automatic quality score of the call's conversation (Phase 11 evaluators); null until it is graded. */
  quality: CallQuality | null;
};

/** How the call scored with the workspace's evaluators. */
export type CallQuality = {
  evaluationId: string;
  /** 0-100, the average of the evaluators that scored it. */
  score: number | null;
  passed: boolean | null;
  results: { evaluator: string; dimension: string; score: number | null; passed: boolean | null; reason: string }[];
};
