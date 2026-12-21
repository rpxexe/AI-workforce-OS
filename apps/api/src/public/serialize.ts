// Phase 17: internal rows -> the public contract (packages/shared/src/public-api.ts). This file is the only place that
// knows both sides: internal refactors change these functions, never what customers receive.
import type { Prisma } from "@workforce/database";
import type {
  CalendarEventInfo,
  CustomerExport,
  GeneratedEmployee,
  PublicCalendarEvent,
  PublicWorkflowDetail,
  WorkflowDefinition,
  WorkflowIssue,
  CallListSummary,
  EmployeeConfig,
  EmployeeTool,
  PublicEmployeeSettings,
  PublicEmployeeTool,
  PublicKnowledgeDocument,
  PublicWebhookDelivery,
  PublicWebhookEndpoint,
  WebhookDeliveryRecord,
  WebhookEndpointInfo,
  DestinationInfo,
  PublicCall,
  PublicCallListDetail,
  PublicCallRecord,
  PublicDestination,
  PublicPlacedCall,
  PublicConversation,
  PublicCustomer,
  PublicEmployee,
  PublicExecution,
  PublicHandoff,
  PublicMessage,
  PublicToolExecution,
  PublicWorkflow,
  PublicWallet,
} from "@workforce/shared";

const lower = <T extends string>(value: string) => value.toLowerCase() as T;
const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null) => d?.toISOString() ?? null;

export const employeeInclude = {
  versions: { orderBy: { number: "desc" }, take: 1 },
  publishedVersion: { select: { number: true } },
} satisfies Prisma.AiEmployeeInclude;

export const toEmployee = (e: Prisma.AiEmployeeGetPayload<{ include: typeof employeeInclude }>): PublicEmployee => {
  const latest = e.versions[0];
  return {
    id: e.id,
    name: latest?.name ?? "",
    role: latest?.role ?? "",
    description: latest?.description ?? "",
    status: lower(e.status),
    language: latest?.language ?? "",
    publishedVersion: e.publishedVersion?.number ?? null,
    latestVersion: latest?.number ?? 0,
    tags: e.tags,
    createdAt: iso(e.createdAt),
    updatedAt: iso(e.updatedAt),
  };
};

const ROLES = { USER: "customer", ASSISTANT: "employee", AGENT: "agent" } as const;
export const toMessage = (m: { id: string; conversationId: string; role: keyof typeof ROLES; content: string; createdAt: Date | string }): PublicMessage => ({
  id: m.id,
  conversationId: m.conversationId,
  role: ROLES[m.role],
  text: m.content,
  createdAt: typeof m.createdAt === "string" ? m.createdAt : iso(m.createdAt),
});

export const conversationInclude = { customer: { select: { customerId: true } } } satisfies Prisma.ConversationInclude;

export const toConversation = (c: Prisma.ConversationGetPayload<{ include: typeof conversationInclude }>): PublicConversation => ({
  id: c.id,
  employeeId: c.employeeId,
  channel: c.channel,
  status: lower(c.status),
  title: c.title,
  customerId: c.customer?.customerId ?? null,
  createdAt: iso(c.createdAt),
  updatedAt: iso(c.updatedAt),
  resolvedAt: isoOrNull(c.resolvedAt),
});

export const toCustomer = (c: Prisma.CustomerGetPayload<{ include: { profile: true } }>): PublicCustomer => ({
  id: c.id,
  externalId: c.externalId,
  name: c.profile?.name ?? null,
  email: c.profile?.email ?? null,
  phone: c.profile?.phone ?? null,
  company: c.profile?.company ?? null,
  createdAt: iso(c.createdAt),
  lastSeenAt: iso(c.lastSeenAt),
});

export const workflowInclude = {
  versions: { orderBy: { number: "desc" }, take: 1, select: { number: true } },
  publishedVersion: { select: { number: true } },
} satisfies Prisma.WorkflowInclude;

export const toWorkflow = (w: Prisma.WorkflowGetPayload<{ include: typeof workflowInclude }>): PublicWorkflow => ({
  id: w.id,
  name: w.name,
  description: w.description,
  status: lower(w.status),
  publishedVersion: w.publishedVersion?.number ?? null,
  latestVersion: w.versions[0]?.number ?? 0,
  createdAt: iso(w.createdAt),
  updatedAt: iso(w.updatedAt),
});

/** Runs started through the public API record "api:<key id>" (the dashboard: a user id). */
export const startedByOf = (startedBy: string): PublicExecution["startedBy"] =>
  startedBy === "webhook" ? "webhook" : startedBy.startsWith("api:") ? "api" : "dashboard";

export const executionInclude = { version: { select: { number: true } } } satisfies Prisma.WorkflowExecutionInclude;

export const toExecution = (e: Prisma.WorkflowExecutionGetPayload<{ include: typeof executionInclude }>): PublicExecution => ({
  id: e.id,
  workflowId: e.workflowId,
  version: e.version.number,
  status: lower(e.status),
  error: e.error,
  startedBy: startedByOf(e.startedBy),
  createdAt: iso(e.createdAt),
  finishedAt: isoOrNull(e.finishedAt),
});

export const toToolExecution = (t: Prisma.ToolExecutionGetPayload<object>): PublicToolExecution => ({
  id: t.id,
  tool: t.tool,
  status: lower(t.status),
  employeeId: t.employeeId,
  conversationId: t.conversationId,
  customerId: t.customerId,
  input: t.input,
  output: t.output,
  error: t.error,
  attempts: t.attempts,
  durationMs: t.durationMs,
  createdAt: iso(t.createdAt),
});

export const toHandoff = (h: Prisma.HandoffGetPayload<object>): PublicHandoff => ({
  id: h.id,
  conversationId: h.conversationId,
  employeeId: h.employeeId,
  trigger: h.trigger,
  reason: h.reason,
  requestedAt: iso(h.requestedAt),
});

export const toPlacedCall = (c: Prisma.CallGetPayload<object>): PublicPlacedCall => ({
  id: c.id,
  employeeId: c.employeeId,
  direction: lower(c.direction),
  status: lower(c.status),
  from: c.from,
  to: c.to,
  mode: c.mode === "bridge" ? "bridge" : "ai",
  metadata: (c.metadata as Record<string, unknown> | null) ?? null,
  createdAt: iso(c.createdAt),
});

/** A call at any moment: toCall's fields with the running statuses, without transcript and recording link. */
export const toCallRecord = (c: Prisma.CallGetPayload<{ include: { recording: { select: { id: true } } } }>): PublicCallRecord => {
  const call: Partial<PublicCall> & Omit<PublicCall, "transcript" | "recordingUrl"> = toCall(c);
  delete call.transcript;
  delete call.recordingUrl;
  return { ...call, status: lower(c.status), recorded: !!c.recording };
};

export const toCallListDetail = (l: CallListSummary): PublicCallListDetail => ({
  id: l.id,
  name: l.name,
  employeeId: l.employeeId,
  status: l.status,
  total: l.total,
  pending: l.counts.PENDING,
  counts: l.counts,
  pauseReason: l.pauseReason,
  createdAt: l.createdAt,
  startedAt: l.startedAt,
  completedAt: l.completedAt,
  budgetUsd: l.budgetUsd,
});

export const toDestination = (d: DestinationInfo): PublicDestination => ({
  id: d.id,
  employeeId: d.employeeId,
  name: d.name,
  type: d.type,
  config: d.config,
  filters: d.filters,
  include: d.include,
  enabled: d.enabled,
  createdAt: d.createdAt,
});

/** `extra`: what call.completed adds when known (bridge calls: the recording link, transcript and summary). */
export const toCall = (
  c: Prisma.CallGetPayload<object>,
  extra: { recordingUrl?: string | null; transcript?: { speaker: string; text: string; offsetMs: number }[]; summary?: string | null } = {},
): PublicCall => ({
  id: c.id,
  employeeId: c.employeeId,
  conversationId: c.conversationId,
  direction: lower(c.direction),
  status: lower(c.status),
  from: c.from,
  to: c.to,
  durationSec: c.durationSec,
  createdAt: iso(c.createdAt),
  endedAt: isoOrNull(c.endedAt),
  mode: c.mode === "bridge" ? "bridge" : "ai",
  metadata: (c.metadata as Record<string, unknown> | null) ?? null,
  recordingUrl: extra.recordingUrl ?? null,
  transcript: (extra.transcript ?? []).map((t) => ({ speaker: lower(t.speaker), text: t.text, offsetMs: t.offsetMs })),
  // Phase B: the call's own analysis first; before it (or without one) the customer's conversation summary.
  summary: c.summary || extra.summary || null,
  leadStatus: (c.leadStatus as PublicCall["leadStatus"]) ?? null,
  sentiment: (c.sentiment as PublicCall["sentiment"]) ?? null,
  sentimentTrend: (c.sentimentTrend as PublicCall["sentimentTrend"]) ?? null,
  variables: (c.variables as PublicCall["variables"]) ?? null,
});

export const toKnowledgeDocument = (d: { id: string; name: string; kind: string; status: string; error: string | null; chunkCount: number; createdAt: Date }): PublicKnowledgeDocument => ({
  id: d.id,
  name: d.name,
  kind: d.kind,
  status: lower(d.status),
  error: d.error,
  chunkCount: d.chunkCount,
  createdAt: iso(d.createdAt),
});

/** A version's config with the public names POST /versions takes (instructions, timeZone). */
export const toEmployeeSettings = (employeeId: string, version: number, c: EmployeeConfig): PublicEmployeeSettings => ({ employeeId, version, ...settingsOf(c) });

/** A config with the public names (instructions, timeZone) POST /v1/employees and POST /versions take. */
const settingsOf = (c: EmployeeConfig) => ({
  name: c.name,
  role: c.role,
  description: c.description,
  personality: c.personality,
  instructions: c.systemInstructions,
  goals: c.goals,
  language: c.language,
  timeZone: c.workingHours.timezone,
  workingHours: c.workingHours,
  escalation: c.escalation,
  calls: c.calls,
  postCall: c.postCall,
});

export const toEmployeeTool = (t: EmployeeTool): PublicEmployeeTool => ({ name: t.name, config: t.config, grantedAt: t.grantedAt });

export const toVoice = (v: { id: string; name: string; provider: string; connectionId: string | null; providerVoiceId: string; createdAt: Date }) => ({
  id: v.id,
  name: v.name,
  provider: v.provider,
  voiceId: v.providerVoiceId,
  connectionId: v.connectionId,
  createdAt: iso(v.createdAt),
});

export const toWebhookEndpoint = (e: WebhookEndpointInfo): PublicWebhookEndpoint => ({
  id: e.id,
  url: e.url,
  description: e.description,
  events: e.events,
  enabled: e.enabled,
  createdAt: e.createdAt,
  pending: e.pending,
  failed: e.failed,
  previousSecretUntil: e.previousSecretUntil,
});

export const toWebhookDelivery = (d: WebhookDeliveryRecord): PublicWebhookDelivery => ({
  id: d.id,
  endpointId: d.endpointId,
  eventId: d.eventId,
  event: d.event,
  status: d.status,
  attempts: d.attempts,
  nextAttemptAt: d.nextAttemptAt,
  deliveredAt: d.deliveredAt,
  createdAt: d.createdAt,
  log: d.log,
});

/** A generator draft with the public field names (instructions, timeZone) of POST /v1/employees. */
export const toGeneratedEmployee = (g: GeneratedEmployee) => ({ employee: settingsOf(g.config), tools: g.tools, knowledgeSourceIds: g.knowledgeSourceIds, channels: g.channels, missing: g.missing });

export const toWorkflowDetail = (
  w: Prisma.WorkflowGetPayload<{ include: typeof workflowInclude }>,
  version: number,
  definition: WorkflowDefinition,
  issues: WorkflowIssue[],
): PublicWorkflowDetail => ({
  ...toWorkflow(w),
  version,
  definition,
  issues: issues.map((i) => ({ nodeId: i.nodeId ?? null, message: i.message, severity: i.severity ?? "error" })),
});

export const toCustomerExport = (e: CustomerExport) => ({
  exportedAt: e.exportedAt,
  customer: {
    id: e.customer.id,
    externalId: e.customer.externalId,
    name: e.customer.name,
    email: e.customer.email,
    phone: e.customer.phone,
    company: e.customer.company,
    createdAt: e.customer.createdAt,
    lastSeenAt: e.customer.lastSeenAt,
  },
  memories: e.memories.map((m) => ({ key: m.key, category: m.category, value: m.value, confidence: m.confidence, conversationId: m.conversationId, updatedAt: m.updatedAt, createdAt: m.createdAt })),
  conversations: e.conversations,
});

export const toCalendarEvent = (e: CalendarEventInfo): PublicCalendarEvent => ({
  id: e.id,
  title: e.title,
  startsAt: e.startsAt,
  endsAt: e.endsAt,
  timeZone: e.timezone,
  attendeeName: e.attendeeName,
  attendeeEmail: e.attendeeEmail,
  notes: e.notes,
  employeeId: e.employee.id,
  customerId: e.customer?.id ?? null,
  conversationId: e.conversationId,
  canceledAt: e.canceledAt,
  meetingUrl: e.meetingUrl,
});

/** The organization's wallet; an organization that never had a billing row is on the free plan with nothing in it. */
export const toWallet = (
  a: Pick<Prisma.BillingAccountGetPayload<object>, "balanceInr" | "plan" | "autoTopUp" | "lowBalanceSentAt" | "walletEmptyAt"> | null,
): PublicWallet => {
  const auto = a?.autoTopUp as { thresholdInr: number; amountInr: number; failed?: string } | null | undefined;
  return {
    balanceInr: Math.round(Number(a?.balanceInr ?? 0) * 100) / 100,
    plan: a?.plan ?? "free",
    autoTopUp: auto && !auto.failed ? { thresholdInr: auto.thresholdInr, amountInr: auto.amountInr } : null,
    lowSince: isoOrNull(a?.lowBalanceSentAt ?? null),
    emptySince: isoOrNull(a?.walletEmptyAt ?? null),
  };
};
