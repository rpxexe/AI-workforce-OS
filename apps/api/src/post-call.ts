// Phase B: after every call (AI or bridge).
//
//   claimDue   finds ended calls nobody has claimed (status final; a bridge call once its recording is processed, or
//              15 minutes on) and claims each once (postCallClaimedAt). The caller queues call/ended for each.
//   handle     the call/ended job: analyzes the call (summary, sentiment, lead status, the employee's variables), queues
//              one delivery per matching destination, and starts workflows triggered by "a call ends". Safe to run
//              again: analysis is skipped once done, deliveries are unique per call, workflows check for an earlier run.
//   deliverDue claims due deliveries (SKIP LOCKED) and sends them: a signed webhook, an email, a Slack message, a Sheets
//              row, a CRM contact, WhatsApp or SMS. A failure is retried on BACKOFF_S, then marked failed; every attempt
//              is logged on the row. Email, SMS and WhatsApp keep the recipients already sent to (sentTo).
//
// shortcut: a claimed call whose job is lost (process crash with in-process jobs) is never analyzed; call.completed still
// goes out 15 minutes after the call. Upgrade: re-claim calls claimed more than 15 minutes ago without analyzedAt.
import { randomUUID } from "node:crypto";
import { analyzeCall, configOf } from "@workforce/agent-runtime";
import type { AIProvider, Route } from "@workforce/ai-provider";
import { Prisma, prisma } from "@workforce/database";
import { openCredentials } from "@workforce/providers";
import {
  destinationConfigSchema,
  destinationFiltersSchema,
  destinationIncludeSchema,
  LANGUAGES,
  LEAD_STATUS_LABELS,
  nodeConfigSchemas,
  postCallOverrideSchema,
  workflowDefinitionSchema,
  type CallAnalysis,
  type CrmRecord,
  type CrmSyncResult,
  type DestinationAttempt,
  type DestinationConfig,
  type DestinationFilters,
  type DestinationInclude,
  type LeadStatus,
  type PublicCall,
} from "@workforce/shared";
import type { Mailer, ToolServices } from "@workforce/tools";
import type { FastifyBaseLogger } from "fastify";
import { signWebhook } from "./public/webhooks.ts";
import { toCall } from "./public/serialize.ts";

/** Seconds to wait after attempt n (1-based) failed; as webhooks.ts: about 3 days in all. */
const BACKOFF_S = [60, 5 * 60, 30 * 60, 2 * 3600, 5 * 3600, 10 * 3600, 24 * 3600];
export const MAX_DELIVERY_ATTEMPTS = BACKOFF_S.length + 1;
const TIMEOUT_MS = 10_000;
const LOG_KEEP = 20;
const FINAL = Prisma.sql`('COMPLETED', 'BUSY', 'NO_ANSWER', 'FAILED', 'CANCELED')`;
export const POST_CALL_EVENT = "call.analyzed";

/** Without an organization (the server's timer): every organization except the test suite's (as webhooks.ts) and suspended ones. */
const orgFilter = (column: Prisma.Sql, organizationId: string | null) =>
  Prisma.sql`${organizationId ? Prisma.sql`AND ${column} = ${organizationId}` : Prisma.sql`AND NOT starts_with(${column}, 'org_test_')`} AND ${column} NOT IN (SELECT id FROM "Organization" WHERE status = 'SUSPENDED')`;

type Scope = { organizationId: string; workspaceId: string };
export type PostCallDeps = {
  /** A model for the route (the router: the tenant's policy for the "post_call" task). */
  provider: (route: Route) => AIProvider;
  timeoutMs: number;
  mailer: Mailer;
  sendSms: ToolServices["sendSms"];
  sendWhatsApp: ToolServices["sendWhatsApp"];
  /** Upserts a contact through one of the organization's CRM connections; null when that connection is gone. */
  crm: (scope: Scope, record: CrmRecord, connectionId: string) => Promise<CrmSyncResult>;
  startWorkflow: (scope: Scope, workflowId: string, input: Record<string, unknown>, startedBy: string) => Promise<unknown>;
  /** safeFetch on the server (public https, no redirects); tests pass a fake. */
  fetch: typeof fetch;
  secret: string | null;
  previousSecret?: string | null;
  recordingLink?: (callId: string) => string | null;
  log: FastifyBaseLogger;
};

/** Whether a destination wants this call. */
export function matches(filters: DestinationFilters, call: Pick<PublicCall, "status" | "direction" | "leadStatus">) {
  if (filters.outcomes.length > 0 && !filters.outcomes.includes(call.status)) return false;
  if (filters.sendFor !== "all" && filters.sendFor !== call.direction) return false;
  if (filters.leadStatuses.length > 0 && !(call.leadStatus && filters.leadStatuses.includes(call.leadStatus))) return false;
  return true;
}

/** The call as a destination receives it: what it does not include is left out (null or empty). */
export const shaped = (call: PublicCall, include: DestinationInclude): PublicCall => ({
  ...call,
  summary: include.summary ? call.summary : null,
  transcript: include.transcript ? call.transcript : [],
  variables: include.variables ? call.variables : null,
  recordingUrl: include.recording ? call.recordingUrl : null,
});

const duration = (sec: number | null) => (sec === null ? "" : sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`);
const SPEAKER: Record<string, string> = { customer: "Caller", employee: "AI", agent: "Team", salesperson: "Salesperson" };

/** The report email, Slack, WhatsApp and SMS carry: plain text, in the order a person reads it. */
export function reportText(call: PublicCall, employeeName: string) {
  const who = call.direction === "inbound" ? call.from : call.to;
  const lines = [
    `Call ${call.direction === "inbound" ? "from" : "to"} ${who} (${employeeName}, ${call.status.replace("_", " ")}${call.durationSec ? `, ${duration(call.durationSec)}` : ""})`,
    [call.leadStatus && `Lead: ${LEAD_STATUS_LABELS[call.leadStatus]}`, call.sentiment && `Mood: ${call.sentiment}${call.sentimentTrend ? ` (${call.sentimentTrend})` : ""}`].filter(Boolean).join(" · "),
    call.summary ?? "",
    ...Object.entries(call.variables ?? {}).flatMap(([k, v]) => (v === null ? [] : [`${k}: ${v}`])),
    call.recordingUrl ? `Recording: ${call.recordingUrl}` : "",
    call.transcript.length > 0 ? `\n${call.transcript.map((t) => `${SPEAKER[t.speaker] ?? t.speaker}: ${t.text}`).join("\n")}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/** A Sheets row: one flat object, a column per field. */
export const sheetRow = (call: PublicCall) => ({
  callId: call.id,
  date: call.endedAt ?? call.createdAt,
  direction: call.direction,
  status: call.status,
  from: call.from,
  to: call.to,
  durationSec: call.durationSec,
  leadStatus: call.leadStatus,
  sentiment: call.sentiment,
  sentimentTrend: call.sentimentTrend,
  summary: call.summary,
  recordingUrl: call.recordingUrl,
  ...Object.fromEntries(Object.entries(call.variables ?? {}).map(([k, v]) => [k, v])),
  ...(call.metadata && { metadata: JSON.stringify(call.metadata) }),
});

/** The CRM contact: the caller's number, identity from variables named like name/email/company, the rest on a note. */
export function crmRecordFor(call: PublicCall): CrmRecord {
  const vars = call.variables ?? {};
  const str = (key: string) => (typeof vars[key] === "string" ? (vars[key] as string) : undefined);
  const details: Record<string, string> = {
    call_id: call.id,
    ...(call.leadStatus && { lead_status: call.leadStatus }),
    ...(call.sentiment && { sentiment: call.sentiment }),
    ...(call.summary && { call_summary: call.summary }),
    ...Object.fromEntries(Object.entries(vars).flatMap(([k, v]) => (v === null || ["name", "email", "company"].includes(k) ? [] : [[k, String(v)]]))),
  };
  return {
    phone: call.direction === "inbound" ? call.from : call.to,
    ...(str("name") && { name: str("name") }),
    ...(str("email") && { email: str("email")!.toLowerCase() }),
    ...(str("company") && { company: str("company") }),
    details,
    source: "voice",
  };
}

export function postCallService(deps: PostCallDeps) {
  const open = (sealed: string) => {
    if (!deps.secret) throw new Error("AI_CREDENTIALS_KEY is not set, so destination secrets cannot be opened");
    return openCredentials(sealed, { current: deps.secret, previous: deps.previousSecret }).credentials;
  };

  /** Claims ended calls not handled yet; `organizationId` limits it to one organization (tests). Returns their ids. */
  async function claimDue(organizationId: string | null = null, limit = 50) {
    const org = orgFilter(Prisma.sql`c."organizationId"`, organizationId);
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      UPDATE "Call" SET "postCallClaimedAt" = now()
      WHERE id IN (
        SELECT c.id FROM "Call" c
        WHERE c."postCallClaimedAt" IS NULL AND c.status::text IN ${FINAL}
          -- A few seconds for the session to save its last lines; never the backlog from before the API was up for days.
          AND coalesce(c."endedAt", c."createdAt") < now() - interval '20 seconds'
          AND coalesce(c."endedAt", c."createdAt") > now() - interval '3 days'
          AND (c.mode <> 'bridge' OR c."processedAt" IS NOT NULL OR coalesce(c."endedAt", c."createdAt") < now() - interval '15 minutes')
          ${org}
        ORDER BY c."endedAt" LIMIT ${limit}
        FOR UPDATE OF c SKIP LOCKED)
      RETURNING id`;
    return rows.map((r) => r.id);
  }

  const callInclude = { transcript: { orderBy: { offsetMs: "asc" } }, recording: { select: { id: true } }, conversation: { select: { customer: { select: { summary: true } } } } } satisfies Prisma.CallInclude;
  type LoadedCall = Prisma.CallGetPayload<{ include: typeof callInclude }>;
  /** The call as its webhooks and destinations receive it (the recording link only when there is a recording). */
  const publicOf = (c: LoadedCall) =>
    toCall(c, { recordingUrl: c.recording ? (deps.recordingLink?.(c.id) ?? null) : null, transcript: c.transcript, summary: c.conversation?.customer?.summary ?? null });

  /** Writes the analysis (once). Bridge calls whose number keeps only the recording or transcript are not analyzed. */
  async function analyze(call: LoadedCall) {
    const version = await prisma.aiEmployeeVersion.findFirst({ where: { employeeId: call.employeeId, number: call.employeeVersion } });
    const config = version ? configOf(version) : null;
    const override = postCallOverrideSchema.safeParse(call.postCall ?? {}).data ?? {};
    const variables = override.variables ?? config?.postCall.variables ?? [];
    const language = override.language && override.language in LANGUAGES ? override.language : (config?.language ?? "en");
    const number = call.mode === "bridge" ? await prisma.phoneNumber.findUnique({ where: { number: call.direction === "INBOUND" ? call.to : call.from } }) : null;
    let analysis: CallAnalysis | null = null;
    let error: string | null = null;
    if (!number || number.bridgeAfterCall === "summary") {
      try {
        const provider = deps.provider({ organizationId: call.organizationId, workspaceId: call.workspaceId, task: "post_call", employeeId: call.employeeId });
        analysis = await analyzeCall(provider, call.transcript, variables, language, deps.timeoutMs);
      } catch (err) {
        deps.log.warn({ err, callId: call.id }, "Post-call analysis failed");
        error = (err instanceof Error ? err.message : "The analysis failed").slice(0, 500);
      }
    }
    await prisma.call.updateMany({
      where: { id: call.id, analyzedAt: null },
      data: {
        analyzedAt: new Date(),
        analysisError: error,
        ...(analysis && {
          summary: analysis.summary,
          sentiment: analysis.sentiment,
          sentimentTrend: analysis.sentimentTrend,
          leadStatus: analysis.leadStatus,
          variables: analysis.variables as Prisma.InputJsonValue,
        }),
      },
    });
  }

  /** The call/ended job. */
  async function handle(callId: string) {
    let call = await prisma.call.findUnique({ where: { id: callId }, include: callInclude });
    if (!call) return;
    if (!call.analyzedAt) {
      await analyze(call);
      call = (await prisma.call.findUnique({ where: { id: callId }, include: callInclude }))!;
    }
    const data = publicOf(call);
    const scope = { organizationId: call.organizationId, workspaceId: call.workspaceId };

    const override = postCallOverrideSchema.safeParse(call.postCall ?? {}).data ?? {};
    const destinations = await prisma.callDestination.findMany({
      where: { ...scope, employeeId: call.employeeId, enabled: true, ...(override.destinationIds && { id: { in: override.destinationIds } }) },
    });
    const deliveries = destinations.flatMap((d) => {
      const filters = destinationFiltersSchema.parse(d.filters);
      if (!matches(filters, data)) return [];
      return [{ ...scope, destinationId: d.id, callId: call.id, payload: shaped(data, destinationIncludeSchema.parse(d.include)) as Prisma.InputJsonValue }];
    });
    if (deliveries.length > 0) await prisma.callDelivery.createMany({ data: deliveries, skipDuplicates: true });

    // Workflows started by "a call ends", for this employee or every one; each once per call.
    const workflows = await prisma.workflow.findMany({ where: { ...scope, status: "ACTIVE", deletedAt: null, publishedVersionId: { not: null } }, include: { publishedVersion: true } });
    for (const w of workflows) {
      const definition = workflowDefinitionSchema.safeParse(w.publishedVersion?.definition);
      const trigger = definition.data?.nodes.find((n) => n.type === "trigger");
      const config = trigger && nodeConfigSchemas.trigger.safeParse(trigger.config).data;
      if (config?.kind !== "call_ended" || (config.employeeId && config.employeeId !== call.employeeId)) continue;
      const earlier = await prisma.workflowExecution.findFirst({ where: { workflowId: w.id, startedBy: "call_ended", input: { path: ["id"], equals: call.id } }, select: { id: true } });
      if (earlier) continue;
      await deps.startWorkflow(scope, w.id, data as unknown as Record<string, unknown>, "call_ended").catch((err: unknown) => deps.log.warn({ err, workflowId: w.id, callId }, "A call-ended workflow could not start"));
    }
  }

  type Destination = Prisma.CallDestinationGetPayload<object>;
  /** POST with a timeout; `ok` decides which statuses count as delivered. */
  const post = async (url: string, body: string, headers: Record<string, string>, ok = (status: number) => status >= 200 && status < 300) => {
    let res: Response;
    try {
      res = await deps.fetch(url, { method: "POST", headers: { "content-type": "application/json", "user-agent": "AIWorkforce-PostCall/1", ...headers }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      throw new Error(err instanceof Error && err.name === "TimeoutError" ? `No answer within ${TIMEOUT_MS / 1000} s` : err instanceof Error ? err.message : String(err));
    }
    await res.body?.cancel().catch(() => {});
    if (!ok(res.status)) throw new Error(`HTTP ${res.status}`);
  };

  /** Sends to each recipient not sent to yet; the ones that went out are kept even when another fails. */
  const each = async (to: string[], sentTo: string[], one: (to: string) => Promise<unknown>) => {
    const done = [...sentTo];
    const errors: string[] = [];
    for (const recipient of to.filter((r) => !sentTo.includes(r))) {
      try {
        await one(recipient);
        done.push(recipient);
      } catch (err) {
        errors.push(`${recipient}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { sentTo: done, error: errors.length > 0 ? errors.join("; ") : null };
  };

  /** Sends one delivery. Returns the recipients now sent to; throws (or returns an error) when it must be retried. */
  async function send(destination: Destination, delivery: { id: string; callId: string | null; payload: PublicCall; sentTo: string[] }, employeeName: string): Promise<{ sentTo: string[]; error: string | null }> {
    // Slack and Sheets URLs are stored sealed, not in `config`: put them back before checking the config.
    const sealedUrl = (destination.type === "slack" || destination.type === "sheets") && destination.encryptedSecret ? open(destination.encryptedSecret).url : undefined;
    if ((destination.type === "slack" || destination.type === "sheets") && !sealedUrl) throw new Error("The URL is missing: enter it again");
    const config = destinationConfigSchema.parse({ ...(destination.config as object), type: destination.type, ...(sealedUrl && { url: sealedUrl }) }) as DestinationConfig;
    const call = delivery.payload;
    const scope = { organizationId: destination.organizationId, workspaceId: destination.workspaceId };
    const text = reportText(call, employeeName);
    const subject = `${call.leadStatus ? `${LEAD_STATUS_LABELS[call.leadStatus as LeadStatus]}: ` : ""}call ${call.direction === "inbound" ? "from" : "to"} ${call.direction === "inbound" ? call.from : call.to}`;
    const none = { sentTo: delivery.sentTo, error: null };
    switch (config.type) {
      case "webhook": {
        const eventId = `${POST_CALL_EVENT}:${delivery.callId ?? delivery.id}`;
        const body = JSON.stringify({ id: eventId, type: POST_CALL_EVENT, createdAt: new Date().toISOString(), workspaceId: destination.workspaceId, data: call });
        const timestamp = Math.floor(Date.now() / 1000);
        const secret = destination.encryptedSecret ? open(destination.encryptedSecret).secret : undefined;
        if (!secret) throw new Error("The signing secret is missing: create this destination again");
        await post(config.url, body, { "webhook-id": eventId, "webhook-timestamp": String(timestamp), "webhook-signature": signWebhook(secret, eventId, timestamp, body) });
        return none;
      }
      case "slack":
      case "sheets": {
        const url = sealedUrl!;
        if (config.type === "slack") await post(url, JSON.stringify({ text }), {});
        // Apps Script runs the script, then answers 302 to its output page (never followed): 302 means it ran.
        else await post(url, JSON.stringify(sheetRow(call)), {}, (status) => (status >= 200 && status < 300) || status === 302);
        return none;
      }
      case "email":
        return each(config.to, delivery.sentTo, (to) =>
          deps.mailer.send({ to, subject, text, idempotencyKey: `post-call:${delivery.id}:${to}` }, { ...scope, employeeId: destination.employeeId }),
        );
      case "sms":
        return each(config.to, delivery.sentTo, (to) =>
          deps.sendSms(scope, { phoneNumberId: config.phoneNumberId, to, text, idempotencyKey: `post-call:${delivery.id}:${to}`, dlt: config.dlt }),
        );
      case "whatsapp": {
        const callRow = delivery.callId ? await prisma.call.findUnique({ where: { id: delivery.callId }, select: { customerId: true, conversationId: true } }) : null;
        return each(config.to, delivery.sentTo, (to) =>
          deps.sendWhatsApp(
            { ...scope, employeeId: destination.employeeId },
            {
              to,
              text,
              customerId: callRow?.customerId ?? "",
              conversationId: callRow?.conversationId ?? "",
              ...(config.template && { template: { ...config.template, variables: [text.slice(0, 1000)] } }),
            },
          ),
        );
      }
      case "crm": {
        const result = await deps.crm(scope, crmRecordFor(call), config.connectionId);
        if (!result) throw new Error("The CRM connection was not found or is turned off");
        return none;
      }
    }
  }

  /** One attempt at a claimed delivery. */
  async function attempt(id: string) {
    const delivery = await prisma.callDelivery.findUnique({ where: { id }, include: { destination: { include: { employee: { select: { versions: { orderBy: { number: "desc" }, take: 1, select: { name: true } } } } } } } });
    if (!delivery || delivery.status !== "pending") return;
    const started = Date.now();
    let result: { sentTo: string[]; error: string | null };
    try {
      result = await send(delivery.destination, { id: delivery.id, callId: delivery.callId, payload: delivery.payload as PublicCall, sentTo: delivery.sentTo }, delivery.destination.employee.versions[0]?.name ?? "AI employee");
    } catch (err) {
      result = { sentTo: delivery.sentTo, error: (err instanceof Error ? err.message : String(err)).slice(0, 500) };
    }
    const attempts = delivery.attempts + 1;
    const done = result.error === null || attempts >= MAX_DELIVERY_ATTEMPTS;
    const entry: DestinationAttempt = { at: new Date(started).toISOString(), ok: result.error === null, error: result.error, durationMs: Date.now() - started };
    await prisma.callDelivery.update({
      where: { id },
      data: {
        attempts,
        sentTo: result.sentTo,
        status: result.error === null ? "succeeded" : done ? "failed" : "pending",
        deliveredAt: result.error === null ? new Date() : null,
        nextAttemptAt: done ? null : new Date(Date.now() + BACKOFF_S[attempts - 1]! * 1000),
        lockedUntil: null,
        log: [...(delivery.log as DestinationAttempt[]), entry].slice(-LOG_KEEP),
      },
    });
  }

  /** Claims due deliveries and attempts them, in parallel. Returns how many were attempted. */
  async function deliverDue(organizationId: string | null = null, limit = 25) {
    const now = new Date();
    const org = orgFilter(Prisma.sql`d."organizationId"`, organizationId);
    const claimed = await prisma.$queryRaw<{ id: string }[]>`
      UPDATE "CallDelivery" SET "lockedUntil" = ${new Date(now.getTime() + 60_000)}
      WHERE id IN (
        SELECT d.id FROM "CallDelivery" d JOIN "CallDestination" t ON t.id = d."destinationId"
        WHERE d.status = 'pending' AND d."nextAttemptAt" <= ${now} AND t.enabled ${org}
          AND (d."lockedUntil" IS NULL OR d."lockedUntil" < ${now})
        ORDER BY d."nextAttemptAt" LIMIT ${limit}
        FOR UPDATE OF d SKIP LOCKED)
      RETURNING id`;
    await Promise.all(claimed.map(({ id }) => attempt(id).catch((err: unknown) => deps.log.error({ err, deliveryId: id }, "Call delivery failed unexpectedly"))));
    return claimed.length;
  }

  /** A sample call sent to one destination now (even when turned off); returns the delivery id. Retried like any delivery. */
  async function sendTest(destination: Destination) {
    const now = new Date().toISOString();
    const sample: PublicCall = {
      id: `test_${randomUUID()}`,
      employeeId: destination.employeeId,
      conversationId: null,
      direction: "inbound",
      status: "completed",
      from: "+14155550100",
      to: "+14155550199",
      durationSec: 95,
      createdAt: now,
      endedAt: now,
      mode: "ai",
      metadata: { test: true },
      recordingUrl: null,
      transcript: [
        { speaker: "customer", text: "Hi, I'd like a quote for the premium plan.", offsetMs: 1200 },
        { speaker: "employee", text: "Of course. What budget do you have in mind?", offsetMs: 4100 },
      ],
      summary: "A test call from AI Workforce: the caller asked for a quote for the premium plan.",
      leadStatus: "interested",
      sentiment: "positive",
      sentimentTrend: "steady",
      variables: { budget: 50000 },
    };
    const payload = shaped(sample, destinationIncludeSchema.parse(destination.include));
    const delivery = await prisma.callDelivery.create({
      data: { organizationId: destination.organizationId, workspaceId: destination.workspaceId, destinationId: destination.id, payload: payload as Prisma.InputJsonValue, lockedUntil: new Date(Date.now() + 60_000) },
    });
    await attempt(delivery.id);
    return delivery.id;
  }

  /** The sweep: claims ended calls (the caller queues them) and sends due deliveries, up to `rounds` rounds. */
  async function tick(queue: (callId: string) => Promise<unknown>, organizationId: string | null = null, rounds = 1) {
    const ids = await claimDue(organizationId);
    await Promise.all(ids.map((id) => queue(id).catch((err: unknown) => deps.log.error({ err, callId: id }, "Queueing post-call work failed"))));
    let sent = 0;
    for (let i = 0; i < rounds; i++) {
      const n = await deliverDue(organizationId);
      sent += n;
      if (n < 25) break;
    }
    return { claimed: ids.length, sent };
  }

  return { claimDue, handle, deliverDue, sendTest, tick };
}
export type PostCallService = ReturnType<typeof postCallService>;
