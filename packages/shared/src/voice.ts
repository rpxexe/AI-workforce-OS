// Phone numbers and calls.
import { z } from "zod";
import { pagingQuery, type CursorPage } from "./paging.ts";

export const e164 = z.string().trim().regex(/^\+[1-9]\d{6,14}$/, "Use international format, e.g. +14155550100");
/** "{name}" is replaced with the employee's name when the call starts. */
const greeting = z.string().trim().min(1).max(300);

/** The voice session's idle and maximum call length defaults (the API's VoiceLimits); also the defaults of an employee's call settings. */
export const DEFAULT_IDLE_SEC = 15;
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

/** `greeting: null` goes back to the default, which is said in the employee's language. */
export const updatePhoneNumberSchema = z.object({ greeting: greeting.nullable() });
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
});
export type PlaceCall = z.infer<typeof placeCallSchema>;

// ---- API responses (dates are ISO strings) ----

export type PhoneNumberInfo = {
  id: string;
  number: string;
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
};

export const CALL_STATUSES = ["QUEUED", "RINGING", "IN_PROGRESS", "COMPLETED", "BUSY", "NO_ANSWER", "FAILED", "CANCELED"] as const satisfies readonly CallStatus[];

/** Filters and cursor paging of `GET /workspaces/:workspaceId/calls`, newest first. */
export const listCallsQuery = z.object({
  employeeId: z.string().min(1).optional(),
  direction: z.enum(["INBOUND", "OUTBOUND"]).optional(),
  status: z.enum(CALL_STATUSES).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  /** Part of the caller's or the called number. */
  q: z.string().trim().max(40).optional(),
  callListId: z.string().min(1).optional(),
  ...pagingQuery,
});
export type ListCallsQuery = z.infer<typeof listCallsQuery>;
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
  createdAt: string;
  endedAt: string | null;
};

export const toTransferRecord = (t: { id: string; callId: string; to: string; status: CallTransferRecord["status"]; error: string | null; talkSec: number | null; createdAt: Date; endedAt: Date | null }): CallTransferRecord => ({
  id: t.id,
  callId: t.callId,
  to: t.to,
  status: t.status,
  error: t.error,
  talkSec: t.talkSec,
  createdAt: t.createdAt.toISOString(),
  endedAt: t.endedAt?.toISOString() ?? null,
});

export type CallDetail = CallSummary & {
  transfers: CallTransferRecord[];
  employeeVersion: number;
  participants: { role: "CUSTOMER" | "EMPLOYEE" | "AGENT"; phoneNumber: string | null; customerId: string | null; employeeId: string | null }[];
  /** AGENT: a person who took the call over. */
  transcript: { speaker: "CUSTOMER" | "EMPLOYEE" | "AGENT"; text: string; offsetMs: number; interrupted: boolean }[];
  /** What the call was about, when a summary was made. */
  summary: string | null;
};
