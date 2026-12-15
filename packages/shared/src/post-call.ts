// Phase B: what is worked out after every call (summary, sentiment, lead status, variables) and where it is sent.
import { z } from "zod";
import { SENTIMENTS, type Sentiment } from "./insights.ts";

// No imports from employee.ts or voice.ts: both import this file.
const e164 = z.string().trim().regex(/^\+[1-9]\d{6,14}$/, "Use international format, e.g. +14155550100");

export const LEAD_STATUSES = ["interested", "not_interested", "callback", "wrong_number", "no_conversation"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  interested: "Interested",
  not_interested: "Not interested",
  callback: "Call back",
  wrong_number: "Wrong number",
  no_conversation: "No conversation",
};
/** How the caller's mood moved from the start of the call to its end. */
export const SENTIMENT_TRENDS = ["improving", "steady", "worsening"] as const;
export type SentimentTrend = (typeof SENTIMENT_TRENDS)[number];
export { SENTIMENTS, type Sentiment };

export const VARIABLE_TYPES = ["text", "number", "boolean", "date", "choice"] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];
export const VARIABLE_TYPE_LABELS: Record<VariableType, string> = { text: "Text", number: "Number", boolean: "Yes / no", date: "Date", choice: "One of a list" };
export const MAX_VARIABLES = 20;

/** One piece of information to take from every call, e.g. budget (number) or plan (choice). */
export const callVariableSchema = z
  .object({
    key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/, "Use lowercase letters, digits and _ (e.g. budget)"),
    type: z.enum(VARIABLE_TYPES),
    /** What it means, for the model: "The monthly budget in rupees". */
    description: z.string().trim().max(300).default(""),
    /** choice only: the allowed values. */
    options: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  })
  .refine((v) => v.type !== "choice" || v.options.length >= 2, { path: ["options"], message: "Give at least 2 options" });
export type CallVariable = z.infer<typeof callVariableSchema>;

const variableList = z
  .array(callVariableSchema)
  .max(MAX_VARIABLES, `At most ${MAX_VARIABLES} variables`)
  .refine((list) => new Set(list.map((v) => v.key)).size === list.length, "Each variable needs its own key");

/** The employee's versioned post-call settings. */
export const postCallSettingsSchema = z.object({ variables: variableList });
export type PostCallSettings = z.infer<typeof postCallSettingsSchema>;
export const defaultPostCallSettings = (): PostCallSettings => ({ variables: [] });

/** Given when a call is placed: changes one call's analysis and deliveries. */
export const postCallOverrideSchema = z.object({
  /** Replaces the employee's variables for this call. */
  variables: variableList.optional(),
  /** Only these destinations get this call (they must belong to the call's employee). */
  destinationIds: z.array(z.string().min(1)).max(20).optional(),
  /** The language the summary is written in; default: the employee's. */
  /** A LANGUAGES key (the API checks it; this file cannot import employee.ts). */
  language: z.string().trim().min(2).max(10).optional(),
});
export type PostCallOverride = z.infer<typeof postCallOverrideSchema>;

/** A value taken from a call: null when the caller did not give it or it did not fit its type. */
export type VariableValue = string | number | boolean | null;
export type CallAnalysis = {
  summary: string | null;
  sentiment: Sentiment | null;
  sentimentTrend: SentimentTrend | null;
  leadStatus: LeadStatus | null;
  variables: Record<string, VariableValue>;
};

// ---- Destinations (F4) ----

/** crm: HubSpot, Salesforce, Zoho Bigin or Instantly, through one of the organization's CRM connections. */
export const DESTINATION_TYPES = ["webhook", "email", "slack", "sheets", "crm", "whatsapp", "sms"] as const;
export type DestinationType = (typeof DESTINATION_TYPES)[number];
export const DESTINATION_TYPE_LABELS: Record<DestinationType, string> = {
  webhook: "Webhook",
  email: "Email",
  slack: "Slack",
  sheets: "Google Sheets",
  crm: "CRM",
  whatsapp: "WhatsApp",
  sms: "SMS",
};
/** Types whose URL is a secret: stored sealed, never shown again. */
export const SECRET_URL_TYPES: DestinationType[] = ["slack", "sheets"];

/** Which call outcomes a destination receives. */
export const CALL_OUTCOMES = ["completed", "no_answer", "busy", "failed", "canceled"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const SEND_FOR = ["all", "inbound", "outbound"] as const;

export const destinationFiltersSchema = z.object({
  /** Empty: every outcome. */
  outcomes: z.array(z.enum(CALL_OUTCOMES)).default([]),
  sendFor: z.enum(SEND_FOR).default("all"),
  /** Empty: every lead status (and calls without one). */
  leadStatuses: z.array(z.enum(LEAD_STATUSES)).default([]),
});
export type DestinationFilters = z.infer<typeof destinationFiltersSchema>;

export const destinationIncludeSchema = z.object({
  summary: z.boolean().default(true),
  transcript: z.boolean().default(false),
  variables: z.boolean().default(true),
  recording: z.boolean().default(false),
});
export type DestinationInclude = z.infer<typeof destinationIncludeSchema>;

const httpsUrl = (what: string) =>
  z
    .string()
    .trim()
    .max(2000)
    .url("Enter a full URL")
    .refine((u) => u.startsWith("https://"), `The ${what} must use https`);
const recipients = <T extends z.ZodTypeAny>(item: T) => z.array(item).min(1, "Add at least one recipient").max(10, "At most 10 recipients");

/** The non-secret settings per type; `url` of slack and sheets is sealed on the way in. */
export const destinationConfigSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("webhook"), url: httpsUrl("webhook URL") }),
  z.object({ type: z.literal("email"), to: recipients(z.string().trim().toLowerCase().email("Enter an email address")) }),
  z.object({ type: z.literal("slack"), url: httpsUrl("Slack webhook URL").refine((u) => u.startsWith("https://hooks.slack.com/"), "Use a Slack incoming webhook URL (https://hooks.slack.com/…)") }),
  z.object({ type: z.literal("sheets"), url: httpsUrl("Apps Script URL").refine((u) => u.startsWith("https://script.google.com/"), "Use the web app URL of your Apps Script (https://script.google.com/…)") }),
  z.object({ type: z.literal("crm"), connectionId: z.string().min(1, "Choose a CRM connection") }),
  z.object({
    type: z.literal("whatsapp"),
    to: recipients(e164),
    /**
     * An approved template with one variable ({{1}}, filled with the report): WhatsApp refuses free text to someone who has
     * not written in the last 24 hours. Without one the report is sent as text.
     */
    template: z.object({ name: z.string().trim().min(1).max(512), language: z.string().trim().min(2).max(10), contentSid: z.string().trim().max(64).optional() }).optional(),
  }),
  z.object({
    type: z.literal("sms"),
    phoneNumberId: z.string().min(1, "Choose the number that sends it"),
    to: recipients(e164),
    /** India: the DLT entity and template the report is registered under. */
    dlt: z.object({ entityId: z.string().trim().min(1).max(40), senderId: z.string().trim().min(1).max(20), templateId: z.string().trim().min(1).max(40) }).optional(),
  }),
]);
export type DestinationConfig = z.infer<typeof destinationConfigSchema>;

export const createDestinationSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  config: destinationConfigSchema,
  filters: destinationFiltersSchema.default({ outcomes: [], sendFor: "all", leadStatuses: [] }),
  include: destinationIncludeSchema.default({ summary: true, transcript: false, variables: true, recording: false }),
  enabled: z.boolean().default(true),
});
export type CreateDestination = z.infer<typeof createDestinationSchema>;

/** Omitted fields stay as they are; a new `config` replaces the old one (secret URLs must be given again). */
export const updateDestinationSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  config: destinationConfigSchema.optional(),
  filters: destinationFiltersSchema.optional(),
  include: destinationIncludeSchema.optional(),
  enabled: z.boolean().optional(),
});
export type UpdateDestination = z.infer<typeof updateDestinationSchema>;

/** A destination as the dashboard sees it: secret URLs are replaced by a hint. */
export type DestinationInfo = {
  id: string;
  employeeId: string;
  name: string;
  type: DestinationType;
  /** The config without secrets: slack and sheets show `urlHint` instead of `url`. */
  config: Record<string, unknown> & { urlHint?: string };
  filters: DestinationFilters;
  include: DestinationInclude;
  enabled: boolean;
  createdAt: string;
  /** Deliveries in the last 7 days. */
  pending: number;
  failed: number;
};
/** A webhook destination's signing secret is shown once, on creation. */
export type CreatedDestination = { destination: DestinationInfo; secret: string | null };

export type DestinationAttempt = { at: string; ok: boolean; error: string | null; durationMs: number };
export type DestinationDeliveryRecord = {
  id: string;
  callId: string | null;
  status: "pending" | "succeeded" | "failed";
  attempts: number;
  nextAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  log: DestinationAttempt[];
};

/** The Apps Script the Sheets destination posts to (shown in the dashboard to paste into Extensions > Apps Script). */
export const SHEETS_APPS_SCRIPT = `function doPost(e) {
  var row = JSON.parse(e.postData.contents);
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  var headers = sheet.getLastRow() > 0 ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0] : [];
  Object.keys(row).forEach(function (k) { if (headers.indexOf(k) < 0) { headers.push(k); sheet.getRange(1, headers.length).setValue(k); } });
  sheet.appendRow(headers.map(function (k) { return row[k] === undefined || row[k] === null ? "" : row[k]; }));
  return ContentService.createTextOutput("ok");
}`;
