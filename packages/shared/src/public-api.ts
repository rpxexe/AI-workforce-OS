// Phase 17: the public API's contract. Customers' code depends on these shapes, so they are written here on purpose and
// never derived from internal types or database rows: the API maps internal data into them (apps/api/src/public), every
// response is parsed with its schema before it leaves (unknown fields are dropped), and the OpenAPI document and the
// SDK's types come from the same objects. Changing a shape here is a breaking change for customers: add fields, never
// rename or remove them within /v1.
import { z } from "zod";
import { MEMORY_CATEGORIES } from "./customer.ts";
import { API_SCOPES, updateWebhookEndpointSchema, webhookEndpointSchema, WEBHOOK_EVENTS, WEBHOOK_TEST_EVENT, type ApiScope } from "./developer.ts";
import { callSettingsSchema, escalationSchema, LANGUAGES, workingHoursSchema } from "./employee.ts";
import { providerOverridesSchema } from "./providers.ts";
import { setEmployeeToolsSchema, TOOL_NAMES } from "./tool.ts";
import { createDestinationSchema, destinationFiltersSchema, destinationIncludeSchema, LEAD_STATUSES, postCallSettingsSchema, SENTIMENT_TRENDS, SENTIMENTS } from "./post-call.ts";
import { addCallListRowsSchema, CALL_ENTRY_STATUSES, CALL_LIST_STATUSES, callListRowSchema, createCallListSchema } from "./call-list.ts";
import { addCallConsentsSchema, NUMBER_HEALTH_LEVELS } from "./numbers.ts";
import { BROADCAST_RECIPIENT_STATUSES, BROADCAST_STATUSES, createBroadcastSchema, TEMPLATE_CATEGORIES } from "./broadcast.ts";
import { createDemoLinkSchema } from "./demo-link.ts";
import { variablesSchema } from "./variables.ts";
import { bridgeCallSchema, e164, placeCallSchema } from "./voice.ts";
import { whatsappInsights, whatsappInsightsQuery } from "./whatsapp-insights.ts";

const timestamp = z.iso.datetime();
const id = z.string();

// ---- Resources ----

export const publicEmployee = z.object({
  id,
  name: z.string(),
  role: z.string(),
  description: z.string(),
  status: z.enum(["draft", "active", "paused", "archived"]),
  language: z.string(),
  /** The version customers talk to; null until published. */
  publishedVersion: z.number().int().nullable(),
  latestVersion: z.number().int(),
  /** Labels set in the dashboard (read-only here). */
  tags: z.array(z.string()),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const publicMessage = z.object({
  id,
  conversationId: id,
  /** customer: the person the employee talks to; employee: the AI; agent: a person on the business's team. */
  role: z.enum(["customer", "employee", "agent"]),
  text: z.string(),
  createdAt: timestamp,
});

export const publicConversation = z.object({
  id,
  employeeId: id,
  /** test, api, web_chat, whatsapp, email, voice, workflow. */
  channel: z.string(),
  status: z.enum(["ai_active", "waiting_for_human", "human_active", "resolved", "reopened"]),
  title: z.string(),
  customerId: id.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  resolvedAt: timestamp.nullable(),
});
export const publicConversationDetail = publicConversation.extend({ messages: z.array(publicMessage) });

export const publicCustomer = z.object({
  id,
  /** What channels know the customer by: +digits phone, lower-case email, or the id your code gave. */
  externalId: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  company: z.string().nullable(),
  createdAt: timestamp,
  lastSeenAt: timestamp,
});
export const publicMemory = z.object({ key: z.string(), category: z.string(), value: z.string(), confidence: z.number().nullable(), updatedAt: timestamp });
export const publicCustomerDetail = publicCustomer.extend({ memories: z.array(publicMemory) });

export const publicKnowledgeSource = z.object({ id, name: z.string(), description: z.string(), documentCount: z.number().int(), createdAt: timestamp });
export const publicKnowledgeDocument = z.object({
  id,
  name: z.string(),
  kind: z.string(),
  status: z.enum(["pending", "processing", "ready", "failed"]),
  error: z.string().nullable(),
  chunkCount: z.number().int(),
  createdAt: timestamp,
});
export const publicKnowledgeSourceDetail = publicKnowledgeSource.extend({ documents: z.array(publicKnowledgeDocument) });
export const publicKnowledgeMatch = z.object({
  content: z.string(),
  /** Cosine similarity, 0 to 1. */
  score: z.number(),
  page: z.number().int().nullable(),
  documentId: id,
  documentName: z.string(),
  sourceId: id,
  sourceName: z.string(),
});

export const publicWorkflow = z.object({
  id,
  name: z.string(),
  description: z.string(),
  status: z.enum(["draft", "active", "paused"]),
  publishedVersion: z.number().int().nullable(),
  latestVersion: z.number().int(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

const executionStatus = z.enum(["queued", "running", "waiting", "completed", "failed"]);
export const publicExecution = z.object({
  id,
  workflowId: id,
  version: z.number().int(),
  status: executionStatus,
  error: z.string().nullable(),
  /** api, webhook (the workflow's trigger URL) or dashboard. */
  startedBy: z.enum(["api", "webhook", "dashboard"]),
  createdAt: timestamp,
  finishedAt: timestamp.nullable(),
});
export const publicExecutionDetail = publicExecution.extend({
  input: z.record(z.string(), z.unknown()),
  steps: z.array(
    z.object({
      id,
      nodeId: z.string(),
      nodeType: z.string(),
      attempt: z.number().int(),
      status: z.enum(["running", "waiting", "succeeded", "failed"]),
      output: z.unknown().nullable(),
      error: z.string().nullable(),
      startedAt: timestamp,
      finishedAt: timestamp.nullable(),
    }),
  ),
});

export const publicTool = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  /** JSON Schema of the arguments the employee passes. */
  inputSchema: z.record(z.string(), z.unknown()),
});
export const publicToolExecution = z.object({
  id,
  tool: z.string(),
  status: z.enum(["succeeded", "failed", "denied", "invalid"]),
  employeeId: id,
  conversationId: id.nullable(),
  customerId: id.nullable(),
  input: z.unknown(),
  output: z.unknown().nullable(),
  error: z.string().nullable(),
  attempts: z.number().int(),
  durationMs: z.number().int(),
  createdAt: timestamp,
});

const durationStats = z.object({ count: z.number().int(), averageMs: z.number().nullable(), medianMs: z.number().nullable(), p90Ms: z.number().nullable() });
export const publicAnalytics = z.object({
  from: timestamp,
  to: timestamp,
  conversations: z.object({ total: z.number().int(), byChannel: z.array(z.object({ channel: z.string(), count: z.number().int() })) }),
  messages: z.object({ customer: z.number().int(), employee: z.number().int(), agent: z.number().int() }),
  calls: z.object({ total: z.number().int(), completed: z.number().int(), minutes: z.number() }),
  toolExecutions: z.number().int(),
  workflowExecutions: z.number().int(),
  resolutions: z.number().int(),
  handoffs: z.number().int(),
  replyLatency: durationStats,
  /** What was billed for usage in the range, in USD. */
  billedUsd: z.number(),
  quality: z.object({ evaluations: z.number().int(), averageScore: z.number().nullable(), passRate: z.number().nullable() }),
  daily: z.array(z.object({ date: z.string(), conversations: z.number().int(), messages: z.number().int() })),
});

// Objects only webhooks carry.
export const publicRelease = z.object({
  employeeId: id,
  version: z.number().int(),
  previousVersion: z.number().int().nullable(),
  /** publish: a person published it; promote: a rollout's candidate went to everyone; rollback: back to an earlier version. */
  action: z.enum(["publish", "promote", "rollback"]),
  releasedAt: timestamp,
});
export const publicHandoff = z.object({ id, conversationId: id, employeeId: id, trigger: z.string(), reason: z.string(), requestedAt: timestamp });
export const publicCall = z.object({
  id,
  employeeId: id,
  conversationId: id.nullable(),
  direction: z.enum(["inbound", "outbound"]),
  status: z.enum(["completed", "busy", "no_answer", "failed", "canceled"]),
  from: z.string(),
  to: z.string(),
  durationSec: z.number().int().nullable(),
  createdAt: timestamp,
  endedAt: timestamp.nullable(),
  /** "bridge": connected to a person by the human bridge. */
  mode: z.enum(["ai", "bridge"]),
  /** The metadata given when the call was placed or routed, unchanged. */
  metadata: z.record(z.string(), z.unknown()).nullable(),
  /** Bridge calls: a link to the recording, valid for 7 days. */
  recordingUrl: z.string().nullable(),
  /** What was said, per person, when transcribed (bridge calls with transcript or summary). */
  transcript: z.array(z.object({ speaker: z.enum(["customer", "employee", "agent", "salesperson"]), text: z.string(), offsetMs: z.number().int() })),
  summary: z.string().nullable(),
  /** Phase B: the post-call analysis (null until it ran, or when there was nothing to analyze). */
  leadStatus: z.enum(LEAD_STATUSES).nullable(),
  sentiment: z.enum(SENTIMENTS).nullable(),
  sentimentTrend: z.enum(SENTIMENT_TRENDS).nullable(),
  variables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullable(),
});

/** A call just placed: not ended yet. */
export const publicPlacedCall = z.object({
  id,
  employeeId: id,
  direction: z.enum(["inbound", "outbound"]),
  status: z.enum(["queued", "ringing", "in_progress", "completed", "busy", "no_answer", "failed", "canceled"]),
  from: z.string(),
  to: z.string(),
  mode: z.enum(["ai", "bridge"]),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  createdAt: timestamp,
});

/** Every `error.type` the public API sends. `organization_suspended`: a platform admin suspended the organization (Phase 19). */
export const PUBLIC_ERROR_TYPES = [
  "invalid_request",
  "authentication_failed",
  "permission_denied",
  "not_found",
  "conflict",
  "limit_reached",
  "rate_limited",
  "organization_suspended",
  "server_error",
] as const;
export type PublicErrorType = (typeof PUBLIC_ERROR_TYPES)[number];

export const publicError = z.object({
  error: z.object({
    type: z.enum(PUBLIC_ERROR_TYPES),
    message: z.string(),
    issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});

/** A list answer: pass `nextCursor` back as `cursor` for the next page; null on the last one. */
export const publicDemoLink = z.object({
  id,
  employeeId: id,
  label: z.string(),
  /** The page to share; anyone with it can chat with (and, when `voice`, call) the published employee. */
  url: z.string(),
  voice: z.boolean(),
  expiresAt: timestamp.nullable(),
  revokedAt: timestamp.nullable(),
  maxConversationsPerDay: z.number().int(),
  maxCallMinutesPerDay: z.number().int(),
  createdAt: timestamp,
});

const publicCallList = z.object({
  id: z.string(),
  name: z.string(),
  employeeId: z.string(),
  status: z.enum(CALL_LIST_STATUSES),
  total: z.number(),
  pending: z.number(),
  createdAt: z.string(),
});
/** A call at any moment, also while it runs. Lists leave the transcript and recording link out. */
export const publicCallRecord = publicCall.omit({ transcript: true, recordingUrl: true }).extend({
  status: publicPlacedCall.shape.status,
  /** A recording exists: read the call for its link. */
  recorded: z.boolean(),
});
export const publicCallRecordDetail = publicCallRecord.extend({ transcript: publicCall.shape.transcript, recordingUrl: publicCall.shape.recordingUrl });
export const publicPhoneNumber = z.object({
  id,
  number: z.string(),
  provider: z.string(),
  employeeId: id,
  via: z.enum(["account", "sip"]),
  /** SIP numbers take and place calls only once verified. */
  verified: z.boolean(),
  routing: z.enum(["ai", "bridge"]),
  /** From the last 30 days of outbound AI calls; answerRate is a percentage, null until there are enough calls. */
  health: z.object({ calls: z.number().int(), answerRate: z.number().int().nullable(), level: z.enum(NUMBER_HEALTH_LEVELS) }),
  createdAt: timestamp,
});
const entryCounts = Object.fromEntries(CALL_ENTRY_STATUSES.map((s) => [s, z.number().int()])) as Record<(typeof CALL_ENTRY_STATUSES)[number], z.ZodNumber>;
export const publicCallListDetail = publicCallList.extend({
  /** Contacts per status. */
  counts: z.object(entryCounts),
  /** Why the list paused itself; null when it runs or a person paused it. */
  pauseReason: z.string().nullable(),
  startedAt: timestamp.nullable(),
  completedAt: timestamp.nullable(),
});
export const publicDestination = z.object({
  id,
  employeeId: id,
  name: z.string(),
  type: z.string(),
  /** Settings without secrets: Slack and Sheets show `urlHint` instead of the URL. */
  config: z.record(z.string(), z.unknown()),
  filters: destinationFiltersSchema,
  include: destinationIncludeSchema,
  enabled: z.boolean(),
  createdAt: timestamp,
});
/** Contacts come without row numbers: they are numbered in the order given. */
export const createCallListBody = createCallListSchema.extend({ rows: z.array(callListRowSchema.omit({ row: true })).min(1).max(5000) });
const publicAddedEntries = z.object({
  added: z.number(),
  skipped: z.number(),
  entries: z.array(z.object({ id: z.string(), row: z.number(), phone: z.string(), status: z.enum(CALL_ENTRY_STATUSES), skipReason: z.enum(["called_before", "duplicate", "invalid_number"]).nullable() })),
});
export const publicBroadcast = z.object({
  id,
  name: z.string(),
  employeeId: id,
  template: z.object({ name: z.string(), language: z.string(), category: z.enum(TEMPLATE_CATEGORIES) }),
  /** DRAFT, SENDING, PAUSED (see pauseReason: Meta reported quality or rate trouble), DONE or CANCELED. */
  status: z.enum(BROADCAST_STATUSES),
  pauseReason: z.string().nullable(),
  estimatedCostUsd: z.number(),
  /** Sends allowed per rolling 24 hours: the number's Meta tier. */
  dailyLimit: z.number().int(),
  /** Recipients per status (QUEUED, SENT, DELIVERED, READ, REPLIED, FAILED, SKIPPED...). */
  counts: z.record(z.enum(BROADCAST_RECIPIENT_STATUSES), z.number().int()),
  total: z.number().int(),
  createdAt: timestamp,
  startedAt: timestamp.nullable(),
  finishedAt: timestamp.nullable(),
});
/** An employee version's settings, with the public names (instructions, timeZone) of the fields POST /versions takes. */
export const publicEmployeeSettings = z.object({
  employeeId: id,
  version: z.number().int(),
  name: z.string(),
  role: z.string(),
  description: z.string(),
  personality: z.string(),
  instructions: z.string(),
  goals: z.array(z.string()),
  language: z.string(),
  timeZone: z.string(),
  workingHours: workingHoursSchema,
  escalation: escalationSchema,
  calls: callSettingsSchema,
  postCall: postCallSettingsSchema,
});
export const publicEmployeeTool = z.object({
  name: z.enum(TOOL_NAMES),
  /** The tool's settings; a Google Sheets link is stored sealed and shown as { sealed, hint }. */
  config: z.record(z.string(), z.unknown()),
  grantedAt: timestamp,
});
/** A voice cloned in the workspace; give its `voiceId` as the employee's tts voice (PUT /v1/employees/{id}/providers). */
export const publicVoice = z.object({ id, name: z.string(), provider: z.string(), voiceId: z.string(), connectionId: id.nullable(), createdAt: timestamp });
export const publicWebhookEndpoint = z.object({
  id,
  url: z.string(),
  description: z.string(),
  events: z.array(z.enum(WEBHOOK_EVENTS)),
  enabled: z.boolean(),
  createdAt: timestamp,
  /** Deliveries waiting for a retry, and those that gave up, in the last 7 days. */
  pending: z.number().int(),
  failed: z.number().int(),
  /** While a secret rotation's grace period runs: requests carry both signatures until then. */
  previousSecretUntil: timestamp.nullable(),
});
export const publicWebhookDelivery = z.object({
  id,
  endpointId: id,
  /** The event's id: the webhook-id header. */
  eventId: z.string(),
  event: z.string(),
  status: z.enum(["pending", "succeeded", "failed"]),
  attempts: z.number().int(),
  nextAttemptAt: timestamp.nullable(),
  deliveredAt: timestamp.nullable(),
  createdAt: timestamp,
  log: z.array(z.object({ at: timestamp, statusCode: z.number().int().nullable(), error: z.string().nullable(), durationMs: z.number() })),
});
const page = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item), nextCursor: z.string().nullable() });

// ---- Requests ----

const employeeFields = {
  name: z.string().trim().min(1).max(80),
  role: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500),
  personality: z.string().trim().max(2000),
  /** What the employee must do and must not do. */
  instructions: z.string().trim().max(20000),
  goals: z.array(z.string().trim().min(1).max(200)).max(20),
  language: z.enum(Object.keys(LANGUAGES) as [keyof typeof LANGUAGES, ...(keyof typeof LANGUAGES)[]]),
  /** IANA time zone (Asia/Kolkata): working hours and "tomorrow at 3 PM" are read in it. */
  timeZone: z.string().min(1).max(60),
};
/** A new employee. Other settings (working days, escalation, calls, post-call) start from the dashboard's defaults; change them with POST /versions. */
export const createEmployeeBody = z.object({
  ...employeeFields,
  description: employeeFields.description.default(""),
  personality: employeeFields.personality.default(""),
  instructions: employeeFields.instructions.default(""),
  goals: employeeFields.goals.default([]),
  language: employeeFields.language.default("en"),
  timeZone: employeeFields.timeZone.default("UTC"),
});
/** Settings given in part: only the fields sent change (defaults are not filled in, so nothing left out is reset). */
const patchOf = <S extends z.ZodRawShape>(shape: S) =>
  z.object(Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, ((v instanceof z.ZodDefault ? v.unwrap() : v) as z.ZodType).optional()]))) as unknown as z.ZodObject<{
    [K in keyof S]: z.ZodOptional<S[K]>;
  }>;
/**
 * A new version: the fields given replace the latest version's; everything else is kept. Nothing goes live until published.
 * workingHours, escalation, calls and postCall change only the fields sent inside them; checked like the dashboard's form.
 */
export const saveVersionBody = z.object(employeeFields).partial().extend({
  workingHours: patchOf(workingHoursSchema.shape).optional(),
  escalation: patchOf(escalationSchema.shape).optional(),
  calls: patchOf(callSettingsSchema.shape).optional(),
  postCall: patchOf(postCallSettingsSchema.shape).optional(),
});

export const streamEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("done"),
    conversationId: id,
    status: z.enum(["answered", "held"]),
    handoff: z.boolean(),
    message: publicMessage,
    reply: publicMessage.nullable(),
  }),
  z.object({ type: z.literal("error"), error: z.object({ type: z.string(), message: z.string() }) }),
]);
const idParams = z.object({ id: z.string().min(1) });
const paging = { limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().min(1).optional() };

export const sendMessageBody = z.object({
  message: z.string().trim().min(1).max(8000),
  /** Continue a conversation; leave out to start one. */
  conversationId: z.string().min(1).optional(),
  /** Who is writing (email, phone or your own id), for a new conversation: the employee remembers them across channels. */
  customer: z.string().trim().min(1).max(200).optional(),
  /** Values for {{tags}} in the employee's instructions, kept on the conversation for later messages; null removes one. */
  variables: variablesSchema.optional(),
});
export const sendMessageResult = z.object({
  conversationId: id,
  /** answered: the employee replied; held: people have the conversation, the message was saved for them. */
  status: z.enum(["answered", "held"]),
  /** True when this reply handed the conversation to people. */
  handoff: z.boolean(),
  message: publicMessage,
  reply: publicMessage.nullable(),
});

// ---- Routes ----

type RouteSpec = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** OpenAPI style: /v1/employees/{id}. */
  path: string;
  scope: ApiScope;
  tag: string;
  summary: string;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodObject;
  /** With `stream`: the schema of each server-sent event. */
  response: z.ZodType;
  status?: 200 | 201 | 202;
  /** Accepts an Idempotency-Key header: a retry with the same key returns the first answer instead of acting again. */
  idempotent?: boolean;
  /** Answers with server-sent events (`data: <json>`), one per `response` object. */
  stream?: boolean;
  /** Bytes; default 1 MB. */
  bodyLimit?: number;
};

export const PUBLIC_ROUTES = {
  listEmployees: {
    method: "GET", path: "/v1/employees", scope: "employees:read", tag: "Employees", summary: "List AI employees",
    query: z.object({ ...paging, status: publicEmployee.shape.status.optional() }), response: page(publicEmployee),
  },
  getEmployee: { method: "GET", path: "/v1/employees/{id}", scope: "employees:read", tag: "Employees", summary: "Get an AI employee", params: idParams, response: publicEmployee },
  createEmployee: {
    method: "POST", path: "/v1/employees", scope: "employees:write", tag: "Employees", summary: "Create an AI employee (version 1, not published)",
    body: createEmployeeBody, response: publicEmployee, status: 201, idempotent: true,
  },
  saveEmployeeVersion: {
    method: "POST", path: "/v1/employees/{id}/versions", scope: "employees:write", tag: "Employees",
    summary: "Save a new version from the latest one with the given fields changed (customers keep the published version)",
    params: idParams, body: saveVersionBody, response: publicEmployee, status: 201, idempotent: true,
  },
  publishEmployee: {
    method: "POST", path: "/v1/employees/{id}/publish", scope: "employees:write", tag: "Employees",
    summary: "Make a version live (default: the latest); 409 while a rollout runs",
    params: idParams, body: z.object({ version: z.number().int().positive().optional() }), response: publicEmployee,
  },
  sendMessage: {
    method: "POST", path: "/v1/employees/{id}/messages", scope: "conversations:write", tag: "Conversations",
    summary: "Chat session: send a message and get the reply. Pass `customer` to start a session (the employee remembers them); send the returned `conversationId` to continue it. The published version answers",
    params: idParams, body: sendMessageBody, response: sendMessageResult, idempotent: true,
  },
  streamMessage: {
    method: "POST", path: "/v1/employees/{id}/messages/stream", scope: "conversations:write", tag: "Conversations",
    summary: "Chat session, streamed: same body as /messages; the reply arrives as server-sent events (`text` pieces, then `done` or `error`). `done.handoff` is true when people take over",
    params: idParams, body: sendMessageBody, response: streamEvent, stream: true,
  },
  listConversations: {
    method: "GET", path: "/v1/conversations", scope: "conversations:read", tag: "Conversations", summary: "List chat sessions (conversations on any channel), newest first; filter by employee, customer, channel or status",
    query: z.object({
      ...paging,
      employeeId: z.string().optional(),
      customerId: z.string().optional(),
      channel: z.string().optional(),
      status: publicConversation.shape.status.optional(),
    }),
    response: page(publicConversation),
  },
  getConversation: {
    method: "GET", path: "/v1/conversations/{id}", scope: "conversations:read", tag: "Conversations", summary: "Read a chat session: the conversation with all its messages, including people's replies after a handoff",
    params: idParams, response: publicConversationDetail,
  },
  resolveConversation: {
    method: "POST", path: "/v1/conversations/{id}/resolve", scope: "conversations:write", tag: "Conversations",
    summary: "Mark a conversation resolved (ends a handoff); writing to it again reopens it", params: idParams, response: publicConversation,
  },
  listCustomers: {
    method: "GET", path: "/v1/customers", scope: "customers:read", tag: "Customers", summary: "List customers, most recently seen first",
    query: z.object({ ...paging, externalId: z.string().optional() }), response: page(publicCustomer),
  },
  getCustomer: { method: "GET", path: "/v1/customers/{id}", scope: "customers:read", tag: "Customers", summary: "Get a customer with what the employees remember", params: idParams, response: publicCustomerDetail },
  setCustomerMemory: {
    method: "PUT", path: "/v1/customers/{id}/memories/{key}", scope: "customers:write", tag: "Customers",
    summary: "Set one remembered fact (snake_case key); identity keys name, email, phone, company update the profile. Card numbers and secrets are refused",
    params: z.object({ id: z.string().min(1), key: z.string().min(1).max(50) }),
    body: z.object({ value: z.string().trim().min(1).max(500), category: z.enum(MEMORY_CATEGORIES).optional() }),
    response: publicMemory,
  },
  deleteCustomerMemory: {
    method: "DELETE", path: "/v1/customers/{id}/memories/{key}", scope: "customers:write", tag: "Customers", summary: "Forget one fact",
    params: z.object({ id: z.string().min(1), key: z.string().min(1).max(50) }), response: z.object({ deleted: z.literal(true) }),
  },
  listKnowledgeSources: {
    method: "GET", path: "/v1/knowledge/sources", scope: "knowledge:read", tag: "Knowledge", summary: "List knowledge sources",
    query: z.object(paging), response: page(publicKnowledgeSource),
  },
  createKnowledgeSource: {
    method: "POST", path: "/v1/knowledge/sources", scope: "knowledge:write", tag: "Knowledge", summary: "Create a knowledge source (name unique in the workspace)",
    body: z.object({ name: z.string().trim().min(1).max(100), description: z.string().trim().max(500).default("") }),
    response: publicKnowledgeSource, status: 201, idempotent: true,
  },
  uploadDocument: {
    method: "POST", path: "/v1/knowledge/sources/{id}/documents", scope: "knowledge:write", tag: "Knowledge",
    summary: "Upload a PDF, Word, Excel, PowerPoint, TXT, CSV, Markdown or HTML file (base64, up to 10 MB); it is processed in the background (status pending -> ready)",
    params: idParams, body: z.object({ name: z.string().trim().min(1).max(200), contentBase64: z.string().min(1) }),
    response: publicKnowledgeDocument, status: 201, idempotent: true, bodyLimit: 15 * 1024 * 1024,
  },
  getKnowledgeSource: {
    method: "GET", path: "/v1/knowledge/sources/{id}", scope: "knowledge:read", tag: "Knowledge", summary: "Get a knowledge source with its documents",
    params: idParams, response: publicKnowledgeSourceDetail,
  },
  searchKnowledge: {
    method: "POST", path: "/v1/knowledge/search", scope: "knowledge:read", tag: "Knowledge", summary: "Search knowledge by meaning",
    body: z.object({ query: z.string().trim().min(1).max(1000), sourceIds: z.array(z.string()).optional(), limit: z.number().int().min(1).max(20).default(8) }),
    response: z.object({ data: z.array(publicKnowledgeMatch) }),
  },
  listWorkflows: {
    method: "GET", path: "/v1/workflows", scope: "workflows:read", tag: "Workflows", summary: "List workflows",
    query: z.object(paging), response: page(publicWorkflow),
  },
  getWorkflow: { method: "GET", path: "/v1/workflows/{id}", scope: "workflows:read", tag: "Workflows", summary: "Get a workflow", params: idParams, response: publicWorkflow },
  startExecution: {
    method: "POST", path: "/v1/workflows/{id}/executions", scope: "workflows:write", tag: "Workflows",
    summary: "Start a run of the workflow's published version; `input` is what {{trigger.*}} reads",
    params: idParams, body: z.object({ input: z.record(z.string(), z.unknown()).default({}) }), response: publicExecution, status: 202, idempotent: true,
  },
  listExecutions: {
    method: "GET", path: "/v1/executions", scope: "executions:read", tag: "Executions", summary: "List workflow runs, newest first",
    query: z.object({ ...paging, workflowId: z.string().optional(), status: executionStatus.optional() }), response: page(publicExecution),
  },
  getExecution: { method: "GET", path: "/v1/executions/{id}", scope: "executions:read", tag: "Executions", summary: "Get a workflow run with its steps", params: idParams, response: publicExecutionDetail },
  listTools: { method: "GET", path: "/v1/tools", scope: "tools:read", tag: "Tools", summary: "List the tools employees can be given", response: z.object({ data: z.array(publicTool) }) },
  listToolExecutions: {
    method: "GET", path: "/v1/tools/executions", scope: "tools:read", tag: "Tools", summary: "List tool calls employees made, newest first",
    query: z.object({ ...paging, employeeId: z.string().optional(), conversationId: z.string().optional() }), response: page(publicToolExecution),
  },
  getAnalytics: {
    method: "GET", path: "/v1/analytics", scope: "analytics:read", tag: "Analytics", summary: "Totals and a daily series for a date range (to is exclusive, at most 366 days)",
    query: z.object({ from: z.iso.date(), to: z.iso.date() }), response: publicAnalytics,
  },
  getWhatsAppInsights: {
    method: "GET", path: "/v1/whatsapp/insights", scope: "analytics:read", tag: "Analytics", summary: "WhatsApp delivery, read and reply rates, top errors and a split by template (to is exclusive, at most 92 days)",
    query: whatsappInsightsQuery, response: whatsappInsights,
  },
  createDemoLink: {
    method: "POST", path: "/v1/employees/{id}/demo-links", scope: "employees:write", tag: "Employees",
    summary: "Create a public demo link: a page where anyone can chat with (and call) the published employee, until it expires or is revoked",
    params: idParams, body: createDemoLinkSchema, response: publicDemoLink, status: 201, idempotent: true,
  },
  listDemoLinks: {
    method: "GET", path: "/v1/employees/{id}/demo-links", scope: "employees:read", tag: "Employees", summary: "List an employee's demo links, newest first (at most 100)",
    params: idParams, response: z.object({ data: z.array(publicDemoLink) }),
  },
  revokeDemoLink: {
    method: "DELETE", path: "/v1/demo-links/{id}", scope: "employees:write", tag: "Employees", summary: "Revoke a demo link: its page stops working at once",
    params: idParams, response: publicDemoLink,
  },
  placeCall: {
    method: "POST", path: "/v1/employees/{id}/calls", scope: "calls:write", tag: "Calls",
    summary: "Have the published employee call someone, from one of its phone numbers (default: its first)",
    params: idParams, body: placeCallSchema, response: publicPlacedCall, status: 201, idempotent: true,
  },
  listCalls: {
    method: "GET", path: "/v1/calls", scope: "calls:read", tag: "Calls", summary: "List calls, newest first",
    query: z.object({
      ...paging,
      employeeId: z.string().min(1).optional(),
      direction: z.enum(["inbound", "outbound"]).optional(),
      status: publicPlacedCall.shape.status.optional(),
      leadStatus: z.enum(LEAD_STATUSES).optional(),
    }),
    response: page(publicCallRecord),
  },
  getCall: {
    method: "GET", path: "/v1/calls/{id}", scope: "calls:read", tag: "Calls", summary: "Get a call with its transcript, analysis and a recording link valid for 7 days",
    params: idParams, response: publicCallRecordDetail,
  },
  listPhoneNumbers: {
    method: "GET", path: "/v1/phone-numbers", scope: "numbers:read", tag: "Phone numbers", summary: "List the workspace's phone numbers with their health",
    response: z.object({ data: z.array(publicPhoneNumber) }),
  },
  addCallConsents: {
    method: "POST", path: "/v1/call-consents", scope: "calls:write", tag: "Calls",
    summary: "Record people's consent to promotional calls. Calls from an Indian 140 number are placed only to numbers with consent on record",
    body: addCallConsentsSchema, response: z.object({ added: z.number().int() }), status: 201, idempotent: true,
  },
  withdrawCallConsent: {
    method: "DELETE", path: "/v1/call-consents/{phone}", scope: "calls:write", tag: "Calls", summary: "Withdraw someone's consent to promotional calls",
    params: z.object({ phone: e164 }), response: z.object({ withdrawn: z.literal(true) }),
  },
  listDestinations: {
    method: "GET", path: "/v1/employees/{id}/destinations", scope: "employees:read", tag: "Destinations", summary: "List where an employee's finished calls are sent",
    params: idParams, response: z.object({ data: z.array(publicDestination) }),
  },
  // Not idempotent: the answer holds the signing secret, which must not be stored for a replay.
  createDestination: {
    method: "POST", path: "/v1/employees/{id}/destinations", scope: "employees:write", tag: "Destinations",
    summary: "Send an employee's finished calls somewhere (webhook, email, Slack, Sheets, CRM, WhatsApp, ...). A webhook's signing secret is in this answer only",
    params: idParams, body: createDestinationSchema, response: z.object({ destination: publicDestination, secret: z.string().nullable() }), status: 201,
  },
  deleteDestination: {
    method: "DELETE", path: "/v1/employees/{id}/destinations/{destinationId}", scope: "employees:write", tag: "Destinations", summary: "Delete a destination and its delivery log",
    params: idParams.extend({ destinationId: z.string().min(1) }), response: z.object({ deleted: z.literal(true) }),
  },
  createCallList: {
    method: "POST", path: "/v1/call-lists", scope: "calls:write", tag: "Call lists",
    summary: "Create a call list as a draft; start it to begin calling. Invalid, duplicate and recently answered numbers are skipped",
    body: createCallListBody, response: publicCallListDetail, status: 201, idempotent: true, bodyLimit: 4 * 1024 * 1024,
  },
  getCallList: {
    method: "GET", path: "/v1/call-lists/{id}", scope: "calls:read", tag: "Call lists", summary: "Get a call list with its contacts counted per status",
    params: idParams, response: publicCallListDetail,
  },
  startCallList: {
    method: "POST", path: "/v1/call-lists/{id}/start", scope: "calls:write", tag: "Call lists", summary: "Start a draft or paused call list: it dials inside its calling hours",
    params: idParams, response: publicCallListDetail,
  },
  pauseCallList: {
    method: "POST", path: "/v1/call-lists/{id}/pause", scope: "calls:write", tag: "Call lists", summary: "Pause a running call list; calls in progress finish",
    params: idParams, response: publicCallListDetail,
  },
  cancelCallList: {
    method: "POST", path: "/v1/call-lists/{id}/cancel", scope: "calls:write", tag: "Call lists", summary: "Cancel a call list for good",
    params: idParams, response: publicCallListDetail,
  },
  listCallLists: {
    method: "GET", path: "/v1/call-lists", scope: "calls:write", tag: "Call lists", summary: "List the workspace's call lists, newest first (at most 100)",
    response: z.object({ data: z.array(publicCallList) }),
  },
  addCallListEntries: {
    method: "POST", path: "/v1/call-lists/{id}/entries", scope: "calls:write", tag: "Call lists",
    summary: "Add contacts to a call list while it runs; checked like a new list (invalid, duplicate, answered recently). A completed list runs again",
    params: idParams, body: addCallListRowsSchema, response: publicAddedEntries, status: 201, idempotent: true,
  },
  createBroadcast: {
    method: "POST", path: "/v1/broadcasts", scope: "messages:write", tag: "Broadcasts",
    summary: "Send an approved WhatsApp template to a list of numbers: created and launched at once. Invalid, duplicate and opted-out numbers are skipped; sending stays within the number's Meta tier per 24 hours and pauses on Meta quality or rate errors",
    body: createBroadcastSchema, response: publicBroadcast, status: 201, idempotent: true, bodyLimit: 4 * 1024 * 1024,
  },
  listBroadcasts: {
    method: "GET", path: "/v1/broadcasts", scope: "messages:read", tag: "Broadcasts", summary: "List the workspace's WhatsApp broadcasts, newest first (at most 100)",
    response: z.object({ data: z.array(publicBroadcast) }),
  },
  getBroadcast: {
    method: "GET", path: "/v1/broadcasts/{id}", scope: "messages:read", tag: "Broadcasts", summary: "Get a broadcast with its recipients counted per status",
    params: idParams, response: publicBroadcast,
  },
  getEmployeeSettings: {
    method: "GET", path: "/v1/employees/{id}/settings", scope: "employees:read", tag: "Employees",
    summary: "Read a version's settings (default: the latest): instructions, working hours, escalation, call and post-call settings",
    params: idParams, query: z.object({ version: z.coerce.number().int().positive().optional() }), response: publicEmployeeSettings,
  },
  listEmployeeTools: {
    method: "GET", path: "/v1/employees/{id}/tools", scope: "employees:read", tag: "Employees", summary: "List the tools the employee may use, with their settings",
    params: idParams, response: z.object({ data: z.array(publicEmployeeTool) }),
  },
  setEmployeeTools: {
    method: "PUT", path: "/v1/employees/{id}/tools", scope: "employees:write", tag: "Employees",
    summary: "Replace the tools the employee may use (each config checked by the tool's own schema); applies at once, not per version",
    params: idParams, body: setEmployeeToolsSchema, response: z.object({ data: z.array(publicEmployeeTool) }),
  },
  getEmployeeProviders: {
    method: "GET", path: "/v1/employees/{id}/providers", scope: "employees:read", tag: "Employees",
    summary: "The employee's own AI model, speech recognition, voice and email providers (missing: the organization's default)",
    params: idParams, response: providerOverridesSchema,
  },
  setEmployeeProviders: {
    method: "PUT", path: "/v1/employees/{id}/providers", scope: "employees:write", tag: "Employees",
    summary: "Set the employee's AI model (llm.model) and voice (tts.voice) and other providers; connectionId null is the platform's. Applies at once, not per version",
    params: idParams, body: providerOverridesSchema, response: providerOverridesSchema,
  },
  listVoices: {
    method: "GET", path: "/v1/voices", scope: "employees:read", tag: "Employees", summary: "List the voices cloned in the workspace, newest first",
    response: z.object({ data: z.array(publicVoice) }),
  },
  replyToConversation: {
    method: "POST", path: "/v1/conversations/{id}/messages", scope: "conversations:reply", tag: "Conversations",
    summary: "Reply to the customer as a person, on the conversation's own channel. Takes the conversation over: the AI stays silent until it is resolved",
    params: idParams, body: z.object({ text: z.string().trim().min(1).max(4000) }), response: publicMessage, status: 201, idempotent: true,
  },
  listKnowledgeDocuments: {
    method: "GET", path: "/v1/knowledge/sources/{id}/documents", scope: "knowledge:read", tag: "Knowledge", summary: "List a knowledge source's documents, newest first",
    params: idParams, query: z.object({ ...paging, status: publicKnowledgeDocument.shape.status.optional() }), response: page(publicKnowledgeDocument),
  },
  deleteKnowledgeDocument: {
    method: "DELETE", path: "/v1/knowledge/documents/{id}", scope: "knowledge:write", tag: "Knowledge", summary: "Delete a document with its chunks",
    params: idParams, response: z.object({ deleted: z.literal(true) }),
  },
  deleteKnowledgeSource: {
    method: "DELETE", path: "/v1/knowledge/sources/{id}", scope: "knowledge:write", tag: "Knowledge",
    summary: "Delete a knowledge source with all its documents; employees stop answering from it",
    params: idParams, response: z.object({ deleted: z.literal(true) }),
  },
  listWebhookEndpoints: {
    method: "GET", path: "/v1/webhooks", scope: "webhooks:read", tag: "Webhooks", summary: "List the workspace's webhook endpoints",
    response: z.object({ data: z.array(publicWebhookEndpoint) }),
  },
  getWebhookEndpoint: { method: "GET", path: "/v1/webhooks/{id}", scope: "webhooks:read", tag: "Webhooks", summary: "Get a webhook endpoint", params: idParams, response: publicWebhookEndpoint },
  // Not idempotent: the answer holds the signing secret, which must not be stored for a replay.
  createWebhookEndpoint: {
    method: "POST", path: "/v1/webhooks", scope: "webhooks:write", tag: "Webhooks",
    summary: "Send events to a public https address. The signing secret (whsec_...) is in this answer only",
    body: webhookEndpointSchema.omit({ workspaceId: true }), response: z.object({ endpoint: publicWebhookEndpoint, secret: z.string() }), status: 201,
  },
  updateWebhookEndpoint: {
    method: "PATCH", path: "/v1/webhooks/{id}", scope: "webhooks:write", tag: "Webhooks", summary: "Change an endpoint's address, description, events, or turn it on or off",
    params: idParams, body: updateWebhookEndpointSchema, response: publicWebhookEndpoint,
  },
  deleteWebhookEndpoint: {
    method: "DELETE", path: "/v1/webhooks/{id}", scope: "webhooks:write", tag: "Webhooks", summary: "Delete an endpoint with its delivery log",
    params: idParams, response: z.object({ deleted: z.literal(true) }),
  },
  testWebhookEndpoint: {
    method: "POST", path: "/v1/webhooks/{id}/test", scope: "webhooks:write", tag: "Webhooks",
    summary: "Send a webhook.test event now (even to an endpoint that is off) and get the delivery with its first attempt",
    params: idParams, response: publicWebhookDelivery,
  },
  bridgeCall: {
    method: "POST", path: "/v1/calls/bridge", scope: "calls:write", tag: "Calls",
    summary: "Ring a salesperson from one of your numbers, then connect them to a lead; both hear that the call is recorded",
    body: bridgeCallSchema, response: publicPlacedCall, status: 201, idempotent: true,
  },
} as const satisfies Record<string, RouteSpec>;

export type PublicRoutes = typeof PUBLIC_ROUTES;
export type OperationId = keyof PublicRoutes;
type Part<K extends OperationId, P extends "params" | "query" | "body", Mode extends "in" | "out"> = PublicRoutes[K] extends { [Q in P]: infer S extends z.ZodType }
  ? Mode extends "in" ? z.input<S> : z.output<S>
  : undefined;
/** What a handler receives, validated. */
export type OperationInput<K extends OperationId> = { params: Part<K, "params", "out">; query: Part<K, "query", "out">; body: Part<K, "body", "out"> };
/** What a caller sends (defaults may be left out). */
export type OperationRequest<K extends OperationId> = { params: Part<K, "params", "in">; query: Part<K, "query", "in">; body: Part<K, "body", "in"> };
export type OperationResult<K extends OperationId> = z.output<PublicRoutes[K]["response"]>;

export type PublicEmployee = z.output<typeof publicEmployee>;
export type PublicMessage = z.output<typeof publicMessage>;
export type PublicConversation = z.output<typeof publicConversation>;
export type PublicConversationDetail = z.output<typeof publicConversationDetail>;
export type PublicCustomer = z.output<typeof publicCustomer>;
export type PublicCustomerDetail = z.output<typeof publicCustomerDetail>;
export type PublicKnowledgeSource = z.output<typeof publicKnowledgeSource>;
export type PublicKnowledgeSourceDetail = z.output<typeof publicKnowledgeSourceDetail>;
export type PublicKnowledgeMatch = z.output<typeof publicKnowledgeMatch>;
export type PublicWorkflow = z.output<typeof publicWorkflow>;
export type PublicExecution = z.output<typeof publicExecution>;
export type PublicExecutionDetail = z.output<typeof publicExecutionDetail>;
export type PublicTool = z.output<typeof publicTool>;
export type PublicToolExecution = z.output<typeof publicToolExecution>;
export type PublicAnalytics = z.output<typeof publicAnalytics>;
export type PublicHandoff = z.output<typeof publicHandoff>;
export type PublicCall = z.output<typeof publicCall>;
export type PublicPlacedCall = z.output<typeof publicPlacedCall>;
export type PublicCallRecord = z.output<typeof publicCallRecord>;
export type PublicCallListDetail = z.output<typeof publicCallListDetail>;
export type PublicDestination = z.output<typeof publicDestination>;
export type PublicErrorBody = z.output<typeof publicError>;
export type SendMessageResult = z.output<typeof sendMessageResult>;
export type PublicMemory = z.output<typeof publicMemory>;
export type PublicRelease = z.output<typeof publicRelease>;
export type PublicEmployeeSettings = z.output<typeof publicEmployeeSettings>;
export type PublicEmployeeTool = z.output<typeof publicEmployeeTool>;
export type PublicWebhookEndpoint = z.output<typeof publicWebhookEndpoint>;
export type PublicWebhookDelivery = z.output<typeof publicWebhookDelivery>;
export type PublicKnowledgeDocument = z.output<typeof publicKnowledgeDocument>;
export type StreamEvent = z.output<typeof streamEvent>;

// ---- Webhooks ----

/** The `data` of each event. */
export const WEBHOOK_EVENT_DATA = {
  "conversation.started": publicConversation,
  "conversation.completed": publicConversation,
  "message.received": publicMessage,
  "message.sent": publicMessage,
  "workflow.started": publicExecution,
  "workflow.completed": publicExecution,
  "workflow.failed": publicExecution,
  "human.handoff": publicHandoff,
  "call.completed": publicCall,
  "employee.published": publicRelease,
  "customer.updated": publicCustomer,
  /** Sent once when the call is created; status is what it was when the event was found. */
  "call.started": publicPlacedCall,
  "call_list.completed": publicCallListDetail,
  "broadcast.completed": publicBroadcast,
  "knowledge.document.processed": publicKnowledgeDocument.extend({ sourceId: id }),
  [WEBHOOK_TEST_EVENT]: z.object({ endpointId: id, message: z.string() }),
} as const satisfies Record<(typeof WEBHOOK_EVENTS)[number] | typeof WEBHOOK_TEST_EVENT, z.ZodType>;
type EventData = typeof WEBHOOK_EVENT_DATA;

/** The JSON body of every webhook request. `id` is also the `webhook-id` header: the same on every retry. */
export type WebhookEvent = {
  [T in keyof EventData]: { id: string; type: T; createdAt: string; workspaceId: string; data: z.output<EventData[T]> };
}[keyof EventData];

const webhookEnvelope = (type: string, data: z.ZodType) =>
  z.object({ id: z.string(), type: z.literal(type), createdAt: timestamp, workspaceId: z.string(), data });

// ---- OpenAPI ----

const jsonSchema = (schema: z.ZodType, io: "input" | "output" = "output") => {
  const out = z.toJSONSchema(schema, { io, unrepresentable: "any" }) as Record<string, unknown>;
  delete out.$schema;
  return out;
};

/** The OpenAPI 3.1 document of the public API, built from the route table above. */
export function openApiDocument(serverUrl?: string) {
  const errorRef = { $ref: "#/components/schemas/Error" };
  const errors = Object.fromEntries(
    (
      [
        [400, "The request is invalid (see issues)"],
        [401, "The API key is missing, wrong, expired or revoked"],
        [403, "The key lacks the scope this route needs"],
        [404, "Not found in the key's workspace"],
        [409, "Conflicts with the current state (see message)"],
        [429, "Over the key's requests per minute (see Retry-After)"],
      ] as const
    ).map(([code, description]) => [code, { description, content: { "application/json": { schema: errorRef } } }]),
  );
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [operationId, spec] of Object.entries(PUBLIC_ROUTES) as [string, RouteSpec][]) {
    const parameters = [
      ...Object.entries(spec.params?.shape ?? {}).map(([name, s]) => ({ name, in: "path", required: true, schema: jsonSchema(s as z.ZodType, "input") })),
      ...Object.entries(spec.query?.shape ?? {}).map(([name, s]) => ({
        name,
        in: "query",
        required: !(s as z.ZodType).safeParse(undefined).success,
        schema: jsonSchema(s as z.ZodType, "input"),
      })),
      ...(spec.idempotent ? [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 200 } }] : []),
    ];
    (paths[spec.path] ??= {})[spec.method.toLowerCase()] = {
      operationId,
      tags: [spec.tag],
      summary: spec.summary,
      "x-scope": spec.scope,
      security: [{ apiKey: [] }],
      ...(parameters.length > 0 && { parameters }),
      ...(spec.body && { requestBody: { required: true, content: { "application/json": { schema: jsonSchema(spec.body, "input") } } } }),
      responses: {
        [spec.status ?? 200]: {
          description: spec.stream ? "Server-sent events, each `data:` line one of these objects" : "OK",
          content: { [spec.stream ? "text/event-stream" : "application/json"]: { schema: jsonSchema(spec.response) } },
        },
        ...errors,
      },
    };
  }
  const webhooks = Object.fromEntries(
    Object.entries(WEBHOOK_EVENT_DATA).map(([type, data]) => [
      type,
      {
        post: {
          summary: `${type} (signed: webhook-id, webhook-timestamp, webhook-signature)`,
          requestBody: { content: { "application/json": { schema: jsonSchema(webhookEnvelope(type, data)) } } },
          responses: { 200: { description: "Any 2xx acknowledges the event; anything else is retried" } },
        },
      },
    ]),
  );
  return {
    openapi: "3.1.0",
    info: {
      title: "AI Workforce API",
      version: "1",
      description:
        "Authenticate with `Authorization: Bearer <API key>`. A key belongs to one workspace and carries scopes. Lists page with `limit` and `cursor`. " +
        "Webhooks follow the Standard Webhooks signature scheme: HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<body>` with the endpoint's secret.",
    },
    ...(serverUrl && { servers: [{ url: serverUrl }] }),
    paths,
    webhooks,
    components: {
      securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: `An API key; scopes: ${API_SCOPES.join(", ")}` } },
      schemas: { Error: jsonSchema(publicError) },
    },
  };
}
