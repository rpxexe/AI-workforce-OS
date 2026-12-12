import multipart from "@fastify/multipart";
import { ROLLOUT_INCLUDE, servedVersion, type SavedNotice } from "@workforce/agent-runtime";
import type { AIProvider, EmbeddingProvider, Route } from "@workforce/ai-provider";
import { prisma, type Prisma } from "@workforce/database";
import { factWrites, type MemoryService } from "@workforce/memory";
import {
  addPhoneNumberSchema,
  BRIDGE_AFTER_CALL,
  type RoutingOutcome,
  AMBIENT_MAX_BYTES,
  type AmbientAudio,
  DEFAULT_INBOUND_GREETING,
  DEFAULT_OUTBOUND_GREETING,
  placeCallSchema,
  type CallDetail,
  type CallPage,
  listCallsQuery,
  type PlaceCall,
  type CallRecordingSetting,
  type CallSummary,
  callRecordingSettingSchema,
  type PhoneNumberInfo,
  toTransferRecord,
  updatePhoneNumberSchema,
  type UsageLimiter,
} from "@workforce/shared";
import { openKey, sealKey } from "@workforce/providers";
import type { STTProvider } from "@workforce/stt";
import { dialResultOf, ENDED_STATUSES, HANG_UP, numberFromSipUri, TelephonyError, type DelegatedReport, type TelephonyProvider } from "@workforce/telephony";
import type { ToolExecutor } from "@workforce/tools";
import type { TTSProvider } from "@workforce/tts";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "../auth.ts";
import { SUSPENDED_MESSAGE, suspended } from "../suspension.ts";
import { configOf, employeeParams, within } from "../employees.ts";
import type { WebSocket } from "ws";
import type { ProviderService } from "../providers/service.ts";
import { keysetQuery, pagingContext } from "../cursor.ts";
import { employeeNames } from "../quality.ts";
import { AmbientError, loopFromWav } from "./ambient.ts";
import type { CallBus } from "./bus.ts";
import { extensionOf, SAMPLE_RATE, saveRecording, wavFromMuLaw } from "./recording.ts";
import { monitorRoutes } from "./monitor.ts";
import { runCallSession, streamToken, type VoiceLimits } from "./session.ts";

/** Everything voice needs from outside. Missing pieces make voice routes answer 503, naming them. */
export type VoiceConfig = {
  /** The platform's phone providers (.env). Each number belongs to one, or to an organization's connection. */
  telephony: TelephonyProvider[];
  /** The platform's speech providers (.env): the last level of resolution. */
  stt: STTProvider | null;
  tts: TTSProvider | null;
  /** Phase 14: organizations' connections (telephony accounts, speech) and per-call resolution. */
  providers: ProviderService;
  /** https URL the provider reaches this API at (an ngrok tunnel in development). */
  publicUrl: string | null;
  /** Signs media stream tokens; a provider secret by default. */
  secret: string | null;
  /** Seals what must be read back later (SIP verification codes): AI_CREDENTIALS_KEY. */
  credentialsKey?: string | null;
  limits: VoiceLimits;
  /** How long a browser call may wait for its media stream before it is ended unanswered (default 60 s). */
  webRingMs?: number;
};

type Ai = {
  /** A provider bound to a route (tenant and task): the model router. */
  provider: (route: Route) => AIProvider;
  embedder: () => EmbeddingProvider;
  /** Customer memory for a tenant; extraction runs on the tenant's "memory" model. */
  memory: (scope: { organizationId: string; workspaceId: string }) => MemoryService;
  tools: ToolExecutor;
  timeoutMs: number;
  planLimits?: UsageLimiter;
  /** Told when a finished call's transcript is saved, so open inboxes show it. */
  onSaved?: (notice: SavedNotice) => void;
};

const workspaceParams = z.object({ workspaceId: z.string().min(1) });
const providerParams = z.object({ provider: z.string().min(1), connection: z.string().min(1).optional() });
const numberParams = workspaceParams.extend({ numberId: z.string().min(1) });
const callParams = workspaceParams.extend({ callId: z.string().min(1) });
const testCallSchema = z.object({ version: z.enum(["draft", "published"]).default("published") });
const statusQuery = z.object({ callId: z.string().min(1).optional() });

type Tenant = { organizationId: string; workspaceId: string };

class AlreadySaved extends Error {}

const fill = (template: string, name: string) => template.replaceAll("{name}", name);

// Worded so they fit any employee: Hindi verbs agree with the speaker's gender, "करूँ" does not.
// shortcut: Hindi and Hinglish only, like the session's fixed lines; other languages keep the English default
const GREETINGS_BY_LANGUAGE: Record<string, Record<string, string>> = {
  [DEFAULT_INBOUND_GREETING]: {
    hi: "नमस्ते, मैं {name} हूँ। बताइए, आपकी क्या मदद करूँ?",
    "hi-en": "Namaste, main {name} hoon. Bataiye, aapki kya madad karoon?",
  },
  [DEFAULT_OUTBOUND_GREETING]: {
    hi: "नमस्ते, मैं {name} हूँ। क्या अभी बात करने का सही समय है?",
    "hi-en": "Namaste, main {name} hoon. Kya abhi baat karne ka sahi time hai?",
  },
};
/** The greeting a call opens with: a default one in the employee's language; one someone wrote is kept as written. */
const greetingFor = (template: string, version: { name: string; language: string }) =>
  fill(GREETINGS_BY_LANGUAGE[template]?.[version.language] ?? template, version.name);

const SIP_PROVIDERS = ["twilio", "telnyx"];
const VERIFY_WINDOW_MS = 10 * 60_000;
const VERIFY_WINDOWS_PER_DAY = 5;
const VERIFY_TRIES = 3;
const REFUSE_UNVERIFIED = "Verify this SIP number before it makes calls";

const toNumber = (n: Prisma.PhoneNumberGetPayload<object>, sipUrls?: PhoneNumberInfo["sipUrls"]): PhoneNumberInfo => ({
  id: n.id,
  number: n.number,
  employeeId: n.employeeId,
  greeting: n.greeting,
  createdAt: n.createdAt.toISOString(),
  via: n.via === "sip" ? "sip" : "account",
  verified: n.via !== "sip" || !!n.verifiedAt,
  ...(n.via === "sip" && n.verifyExpiresAt && n.verifyExpiresAt > new Date() && { verifyExpiresAt: n.verifyExpiresAt.toISOString() }),
  ...(sipUrls && { sipUrls }),
  routing: n.routing === "bridge" ? "bridge" : "ai",
  routingUrl: n.routingUrl,
  bridgeFallback: n.bridgeFallback === "message" ? "message" : "ai",
  bridgeAfterCall: (BRIDGE_AFTER_CALL as readonly string[]).includes(n.bridgeAfterCall) ? (n.bridgeAfterCall as PhoneNumberInfo["bridgeAfterCall"]) : "summary",
  hasRoutingSecret: !!n.routingSecretSealed,
});

/** Call context keys remembered on the customer: memory category and key. */
const LEAD_FACTS: Record<string, ["identity" | "lead", string]> = { customer_name: ["identity", "name"], location: ["lead", "location"], budget: ["lead", "budget"] };

/** Employee and customer names and the call list of each call, for list entries. */
async function namesFor(scope: { organizationId: string; workspaceId: string }, calls: { id: string; employeeId: string; customerId: string | null }[]) {
  const customerIds = [...new Set(calls.flatMap((c) => (c.customerId ? [c.customerId] : [])))];
  const [nameOf, profiles, entries] = await Promise.all([
    employeeNames(scope, calls.map((c) => c.employeeId)),
    customerIds.length > 0 ? prisma.customerProfile.findMany({ where: { customerId: { in: customerIds } }, select: { customerId: true, name: true } }) : [],
    prisma.callListEntry.findMany({ where: { callId: { in: calls.map((c) => c.id) } }, select: { callId: true, callListId: true } }),
  ]);
  const customers = new Map(profiles.map((p) => [p.customerId, p.name]));
  const lists = new Map(entries.map((e) => [e.callId, e.callListId]));
  return (c: { id: string; employeeId: string; customerId: string | null }) => ({
    employeeName: nameOf(c.employeeId),
    customerName: (c.customerId && customers.get(c.customerId)) || null,
    callListId: lists.get(c.id) ?? null,
  });
}

/** `recording` is included where the caller asked for it; a call just placed has none. */
const toSummary = (
  c: Prisma.CallGetPayload<object> & { recording?: { id: string } | null },
  names: Pick<CallSummary, "employeeName" | "customerName" | "callListId"> = { employeeName: "", customerName: null, callListId: null },
): CallSummary => ({
  id: c.id,
  employeeId: c.employeeId,
  direction: c.direction,
  status: c.status,
  from: c.from,
  to: c.to,
  conversationId: c.conversationId,
  customerId: c.customerId,
  error: c.error,
  createdAt: c.createdAt.toISOString(),
  answeredAt: c.answeredAt?.toISOString() ?? null,
  endedAt: c.endedAt?.toISOString() ?? null,
  durationSec: c.durationSec,
  recorded: !!c.recording,
  mode: c.mode === "bridge" ? "bridge" : "ai",
  ...names,
});

/** A JSON webhook body as flat parameters: nested values stay JSON text. */
function jsonParams(rawBody: string): Record<string, string> {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return {};
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  return Object.fromEntries(
    Object.entries(body)
      .filter(([, value]) => value !== null && value !== undefined)
      .map(([key, value]) => [key, typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value)]),
  );
}

/** What the caller hears when no one picked up the transferred call. */
const TRANSFER_UNANSWERED = "Sorry, no one from our team could take your call right now. Someone will call you back shortly. Goodbye.";

/** Starts a browser call: the call's id, the media stream's address and the token it presents. */
export type WebCall = (scope: { organizationId: string; workspaceId: string }, employeeId: string, o: { version: "draft" | "published"; from: string; customerId: string | null; limit?: (tx: Prisma.TransactionClient) => Promise<void> }) => Promise<{ callId: string; streamUrl: string; token: string }>;

export function voiceRoutes(app: FastifyInstance, authenticate: Authenticate, voice: VoiceConfig, ai: Ai, bus: CallBus) {
  const { member, admin, inWorkspace } = guards(authenticate);
  monitorRoutes(app, authenticate, voice, bus);

  /** The address and signing secret voice needs whoever's account carries the call, or 503 naming what is missing. */
  const ready = () => {
    if (!voice.publicUrl || !voice.secret)
      throw httpError(
        503,
        `Voice is not configured. Missing in .env: ${[
          voice.telephony.length === 0 && "TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN (or TELNYX_API_KEY / TELNYX_APP_ID, or a phone connection in Settings)",
          !voice.publicUrl && "PUBLIC_URL",
          !voice.secret && "AI_CREDENTIALS_KEY",
        ]
          .filter(Boolean)
          .join(", ")}`,
      );
    const publicUrl = voice.publicUrl.replace(/\/+$/, "");
    return {
      publicUrl,
      secret: voice.secret,
      /** The webhook and stream addresses of a provider: the platform's account, or an organization's connection. */
      urls: (telephony: TelephonyProvider, connectionId: string | null) => {
        const path = `/voice/${telephony.name}${connectionId ? `/c/${connectionId}` : ""}`;
        return {
          streamUrl: `${publicUrl.replace(/^http/, "ws")}${path}/stream`,
          statusUrl: `${publicUrl}${path}/status`,
          inboundUrl: `${publicUrl}${path}/inbound`,
          answerUrl: `${publicUrl}${path}/answer`,
          transferUrl: `${publicUrl}${path}/transfer`,
          amdUrl: `${publicUrl}${path}/amd`,
        };
      },
    };
  };
  /** The provider a number or webhook belongs to: an organization's connection, or the platform's account. */
  const providerOf = (name: string, connectionId: string | null) => voice.providers.telephony(name, connectionId);
  /** Speech for a call: its workflow's, its employee's, the organization's default, or the platform's. */
  const speechFor = async (scope: { organizationId: string; workspaceId: string; employeeId: string; workflowId: string | null }) => {
    const [stt, tts] = await Promise.all([voice.providers.stt(scope), voice.providers.tts(scope)]);
    return { stt, tts };
  };

  /** A finished call's length as usage of its telephony provider ("web": browser calls, which have no provider webhook). */
  const recordCallUsage = (
    call: { id: string; organizationId: string; workspaceId: string; employeeId: string; workflowId: string | null; direction: string },
    provider: string,
    connectionId: string | null,
    seconds: number,
    success: boolean,
  ) =>
    voice.providers.recorder({ organizationId: call.organizationId, workspaceId: call.workspaceId, employeeId: call.employeeId, workflowId: call.workflowId }, "telephony", "voice")({
      requestId: call.id,
      attempt: 1,
      provider,
      model: call.direction.toLowerCase(),
      connectionId,
      operation: "call",
      latencyMs: 0,
      success,
      errorKind: null,
      error: null,
      seconds,
      costUsd: null,
    });

  /**
   * A delegated call's recording, copied from the provider when the employee records calls. The provider may still be
   * preparing it when the webhook comes, so it is fetched in the background: at `readyAt`, then retried.
   * shortcut: retries live in this process and are lost on a restart; move to a queued job if recordings go missing.
   */
  const fetchingRecordings = new Set<string>();
  const fetchRecording = (call: Prisma.CallGetPayload<object>, recording: NonNullable<ReturnType<NonNullable<TelephonyProvider["recordingOf"]>>>, log: FastifyBaseLogger) => {
    if (fetchingRecordings.has(call.id)) return; // OmniDimension retried its webhook while we fetch
    fetchingRecordings.add(call.id);
    const done = () => fetchingRecordings.delete(call.id);
    const RETRY_AFTER_MS = [30_000, 120_000, 600_000];
    const firstWait = Math.min(Math.max(0, (recording.readyAt?.getTime() ?? 0) - Date.now()), 600_000);
    const attempt = async (i: number): Promise<void> => {
      const [employee, existing] = await Promise.all([
        prisma.aiEmployee.findUnique({ where: { id: call.employeeId }, select: { recordCalls: true } }),
        prisma.callRecording.findUnique({ where: { callId: call.id }, select: { id: true } }),
      ]);
      if (!employee?.recordCalls || existing) return void done(); // already saved, or recording turned off
      try {
        const { audio, contentType } = await recording.download();
        const durationMs = ((await prisma.call.findUnique({ where: { id: call.id }, select: { durationSec: true } }))?.durationSec ?? 0) * 1000;
        await saveRecording((organizationId) => voice.providers.storage(organizationId), { organizationId: call.organizationId, workspaceId: call.workspaceId, callId: call.id, audio, durationMs, contentType });
        done();
      } catch (err) {
        if (i >= RETRY_AFTER_MS.length) {
          done();
          return log.warn({ err, callId: call.id }, "Call recording not saved");
        }
        later(i + 1, RETRY_AFTER_MS[i]!);
      }
    };
    const later = (i: number, ms: number) =>
      setTimeout(
        () =>
          void attempt(i).catch((err: unknown) => {
            done();
            log.warn({ err, callId: call.id }, "Call recording not saved");
          }),
        ms,
      ).unref();
    later(0, firstWait);
  };

  /** The version that answers a call with this customer (published, or a rollout's candidate), or null if the employee cannot take calls. */
  /**
   * A delegated call's transcript (the provider's agent talked): saved once as the call's conversation, transcript and
   * message log, with the summary and what was learned in the customer's memory. Retried webhooks find it saved.
   */
  const saveReport = async (call: Prisma.CallGetPayload<object>, report: DelegatedReport, log: FastifyBaseLogger) => {
    if (call.conversationId || report.turns.length === 0) return;
    const scope = { organizationId: call.organizationId, workspaceId: call.workspaceId };
    const firstWords = report.turns.find((t) => t.speaker === "CUSTOMER")?.text;
    const ourNumber = call.direction === "INBOUND" ? call.to : call.from;
    const callerNumber = call.direction === "INBOUND" ? call.from : call.to;
    const saved = await prisma
      .$transaction(async (tx) => {
        const conversation = await tx.conversation.create({
          data: {
            ...scope,
            employeeId: call.employeeId,
            channel: "voice",
            title: (firstWords ?? `Call with ${callerNumber}`).slice(0, 80),
            createdBy: "voice",
            ...(call.customerId && { customer: { create: { customerId: call.customerId, summary: report.summary } } }),
          },
        });
        // A retried webhook racing this one: whoever claims the call first keeps its conversation.
        const { count } = await tx.call.updateMany({ where: { id: call.id, conversationId: null }, data: { conversationId: conversation.id } });
        if (count === 0) throw new AlreadySaved();
        const base = Date.now();
        await tx.conversationMessage.createMany({
          data: report.turns.map((t, i) => ({
            organizationId: conversation.organizationId,
            workspaceId: conversation.workspaceId,
            conversationId: conversation.id,
            role: t.speaker === "CUSTOMER" ? ("USER" as const) : ("ASSISTANT" as const),
            content: t.text,
            ...(t.speaker === "EMPLOYEE" && { employeeVersion: call.employeeVersion, provider: call.provider }),
            createdAt: new Date(base + i), // keeps the turn order
          })),
        });
        await tx.callTranscript.createMany({ data: report.turns.map((t) => ({ callId: call.id, speaker: t.speaker, text: t.text, offsetMs: t.offsetMs })) });
        await tx.channelMessage.createMany({
          data: report.turns.map((t) => ({
            ...scope,
            employeeId: call.employeeId,
            channel: "voice",
            customerId: call.customerId,
            conversationId: conversation.id,
            direction: t.speaker === "CUSTOMER" ? ("INBOUND" as const) : ("OUTBOUND" as const),
            status: t.speaker === "CUSTOMER" ? ("ANSWERED" as const) : ("SENT" as const),
            from: t.speaker === "CUSTOMER" ? callerNumber : ourNumber,
            to: t.speaker === "CUSTOMER" ? ourNumber : callerNumber,
            text: t.text,
          })),
        });
        return conversation;
      })
      .catch((err: unknown) => {
        if (err instanceof AlreadySaved) return null;
        throw err;
      });
    if (saved) ai.onSaved?.({ organizationId: saved.organizationId, workspaceId: saved.workspaceId, employeeId: saved.employeeId, conversationId: saved.id });
    if (!saved || !call.customerId) return;
    const said = (speaker: "CUSTOMER" | "EMPLOYEE") =>
      report.turns
        .filter((t) => t.speaker === speaker)
        .map((t) => t.text)
        .join("\n");
    void ai
      .memory(scope)
      .remember({ ...scope, customerId: call.customerId, conversationId: saved.id, customerMessage: said("CUSTOMER"), reply: said("EMPLOYEE") })
      .catch((err: unknown) => log.error({ err, callId: call.id }, "Updating customer memory failed"));
  };

  const liveVersion = async (employeeId: string, customer: string) => {
    const employee = await prisma.aiEmployee.findUnique({ where: { id: employeeId }, include: { publishedVersion: true, ...ROLLOUT_INCLUDE } });
    return employee?.status === "ACTIVE" && employee.publishedVersion ? servedVersion(employee.publishedVersion, employee.activeRollout, customer) : null;
  };

  /**
   * Takes an inbound call to one of our numbers: the Call row (once per provider call id, since providers retry), or
   * what the caller should hear instead. The number must be on the account the call came in on.
   */
  const admit = async (telephony: TelephonyProvider, connectionId: string | null, sid: string, from: string, to: string): Promise<{ refused: string } | { call: { id: string } }> => {
    to = numberFromSipUri(to);
    const number = await prisma.phoneNumber.findUnique({ where: { number: to } });
    // The number must be on the account that called: another organization's connection cannot ring it.
    if (!number || number.provider !== telephony.name || (number.connectionId ?? null) !== connectionId) return { refused: "This number is not in service." };
    if (await suspended(number.organizationId)) return { refused: "Sorry, this service is unavailable." };
    // A SIP number takes no calls until verified; the one call it takes meanwhile reads out the code.
    if (number.via === "sip" && !number.verifiedAt) {
      if (!number.verifyCodeSealed || !number.verifyExpiresAt || number.verifyExpiresAt <= new Date() || !voice.credentialsKey) return { refused: "This number is not in service." };
      try {
        const spaced = openKey(number.verifyCodeSealed, voice.credentialsKey).split("").join(" ");
        return { refused: `Your verification code is ${spaced}. Again: ${spaced}.` };
      } catch {
        return { refused: "This number is not in service." }; // sealed under another key: the window is unusable
      }
    }
    const version = await liveVersion(number.employeeId, from);
    if (!version) return { refused: "Sorry, no one is available to take your call right now. Please try again later." };
    const speech = await speechFor({ organizationId: number.organizationId, workspaceId: number.workspaceId, employeeId: number.employeeId, workflowId: null });
    if (!speech.stt?.open || !speech.tts) return { refused: "Sorry, this line is not set up to take calls yet. Please try again later." };
    // Plan limits (Phase 16): no new calls once the period's voice minutes are used up; a call in progress finishes.
    if (await ai.planLimits?.(number.organizationId, ["voiceMinutes"])) return { refused: "Sorry, this line cannot take calls right now. Please try again later." };

    // The provider retries webhooks; one call row per call.
    let call = await prisma.call.findUnique({ where: { providerCallId: sid } });
    if (!call) {
      const scope = { organizationId: number.organizationId, workspaceId: number.workspaceId };
      const customerId = from ? await ai.memory(scope).identify(scope, from) : null;
      call = await prisma.call.create({
        data: {
          ...scope,
          employeeId: number.employeeId,
          employeeVersion: version.number,
          customerId,
          direction: "INBOUND",
          status: "RINGING",
          from,
          to,
          provider: telephony.name,
          connectionId,
          providerCallId: sid,
          greeting: greetingFor(number.greeting, version),
          participants: {
            create: [
              { role: "CUSTOMER", phoneNumber: from, customerId },
              { role: "EMPLOYEE", phoneNumber: to, employeeId: number.employeeId },
            ],
          },
        },
      });
    }
    return { call };
  };

  // ---- Provider webhooks and the media stream (public, signature-checked) ----

  void app.register(async (hooks) => {
    // Kept raw: some providers sign the exact body.
    hooks.addContentTypeParser(["application/x-www-form-urlencoded", "application/json"], { parseAs: "string" }, (_req, body, done) =>
      done(null, body),
    );
    const verified = async (req: FastifyRequest) => {
      const v = ready();
      const { provider, connection = null } = providerParams.parse(req.params);
      const telephony = await providerOf(provider, connection);
      const rawBody = typeof req.body === "string" ? req.body : "";
      const params = rawBody.trimStart().startsWith("{") ? jsonParams(rawBody) : Object.fromEntries(new URLSearchParams(rawBody));
      // Signed over the exact URL the provider called.
      if (!telephony.verifyWebhook({ url: v.publicUrl + req.url, params, rawBody, headers: req.headers }))
        throw httpError(403, "Invalid webhook signature");
      return { v, telephony, params, connectionId: connection };
    };
    /** Each webhook answers for the platform's account (/voice/<provider>/...) and for connections (/voice/<provider>/c/<id>/...). */
    const both = (path: string, handler: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => {
      hooks.post(`/voice/:provider${path}`, handler);
      hooks.post(`/voice/:provider/c/:connection${path}`, handler);
    };

    both("/inbound", async (req, reply) => {
      const { v, telephony, params, connectionId } = await verified(req);
      reply.type(telephony.markupType ?? "text/xml");
      const { providerCallId, from, to } = telephony.inboundOf?.(params) ?? { providerCallId: params.CallSid ?? "", from: params.From ?? "", to: params.To ?? "" };
      const admitted = await admit(telephony, connectionId, providerCallId, from, to);
      if ("refused" in admitted) return telephony.sayAndHangUp(admitted.refused);
      return telephony.connectToStream(v.urls(telephony, connectionId).streamUrl, { callId: admitted.call.id, token: streamToken(v.secret, admitted.call.id) });
    });

    // Providers that fetch an outbound call's markup when it is answered (Plivo): connects it to the stream.
    both("/answer", async (req, reply) => {
      const { v, telephony, params, connectionId } = await verified(req);
      reply.type(telephony.markupType ?? "text/xml");
      const { callId } = z.object({ callId: z.string().min(1) }).parse(req.query);
      const call = await prisma.call.findFirst({ where: { id: callId, provider: telephony.name, connectionId, direction: "OUTBOUND" } });
      if (!call || ENDED_STATUSES.includes(call.status)) return telephony.sayAndHangUp("Goodbye.");
      const providerCallId = telephony.inboundOf?.(params).providerCallId;
      if (!call.providerCallId && providerCallId) await prisma.call.update({ where: { id: call.id }, data: { providerCallId } });
      return telephony.connectToStream(v.urls(telephony, connectionId).streamUrl, { callId: call.id, token: streamToken(v.secret, call.id) });
    });

    // Providers whose transfer fetches markup from a URL (Plivo): the dial for a transfer in progress.
    both("/dial", async (req, reply) => {
      const { v, telephony, connectionId } = await verified(req);
      reply.type(telephony.markupType ?? "text/xml");
      const { transferId } = z.object({ transferId: z.string().min(1) }).parse(req.query);
      const attempt = await prisma.callTransfer.findUnique({ where: { id: transferId }, include: { call: { select: { provider: true, connectionId: true } } } });
      if (!attempt || attempt.status !== "INITIATED" || attempt.call.provider !== telephony.name || (attempt.call.connectionId ?? null) !== connectionId || !telephony.dialMarkup)
        return telephony.sayAndHangUp(TRANSFER_UNANSWERED);
      return telephony.dialMarkup(attempt.to, `${v.urls(telephony, connectionId).transferUrl}?transferId=${attempt.id}`);
    });

    both("/status", async (req, reply) => {
      const { telephony, params, connectionId } = await verified(req);
      const { providerCallId, status, durationSec } = telephony.statusOf(params);
      const { callId } = statusQuery.parse(req.query);
      // Delegated providers sign our call id into the URL; their own ids are not ours to match on.
      let call = telephony.delegated
        ? callId
          ? await prisma.call.findFirst({ where: { id: callId, provider: telephony.name, connectionId } })
          : null
        : providerCallId
          ? await prisma.call.findFirst({ where: { providerCallId, provider: telephony.name, connectionId } })
          : null;
      // An outbound call whose provider did not return its id when placed: the first callback names it.
      if (!call && callId && providerCallId && !telephony.delegated) {
        const placed = await prisma.call.findFirst({ where: { id: callId, provider: telephony.name, connectionId, providerCallId: null } });
        if (placed) call = await prisma.call.update({ where: { id: placed.id }, data: { providerCallId } });
      }
      // The billed length, once: call minutes are usage of the telephony provider (Phase 14).
      if (call && durationSec !== null && call.durationSec === null) recordCallUsage(call, telephony.name, connectionId, durationSec, status !== "FAILED");
      if (call && status && !ENDED_STATUSES.includes(call.status)) {
        const ended = ENDED_STATUSES.includes(status);
        await prisma.call.update({
          where: { id: call.id },
          data: {
            status,
            ...(status === "IN_PROGRESS" && !call.answeredAt && { answeredAt: new Date() }),
            ...(ended && { endedAt: call.endedAt ?? new Date() }),
            ...(durationSec !== null && { durationSec }),
          },
        });
      } else if (call && durationSec !== null) {
        // The session may have marked it ended first; the provider's duration is the one billed.
        await prisma.call.update({ where: { id: call.id }, data: { durationSec } });
      }
      const report = call && telephony.reportOf?.(params);
      if (call && report) await saveReport(call, report, req.log);
      const recording = call && telephony.recordingOf?.(params);
      if (call && recording) fetchRecording(call, recording, req.log);
      return reply.code(204).send();
    });

    // An answering machine detection result for a call we placed: stored, and sent to the call's session wherever it runs.
    both("/amd", async (req, reply) => {
      const { telephony, params, connectionId } = await verified(req);
      const { callId } = z.object({ callId: z.string().min(1) }).parse(req.query);
      const detected = telephony.answeredByOf?.(params);
      const call = detected ? await prisma.call.findFirst({ where: { id: callId, provider: telephony.name, connectionId, direction: "OUTBOUND" } }) : null;
      // The result must be about this call: a call id signed into one call's URL cannot steer another.
      if (call && detected && (!call.providerCallId || !detected.providerCallId || call.providerCallId === detected.providerCallId)) {
        await prisma.call.update({ where: { id: call.id }, data: { answeredBy: detected.result } });
        bus.command(call.id, { type: "answered_by", result: detected.result, beepDone: detected.beepDone });
      }
      return reply.code(204).send();
    });

    // How a live transfer to a person ended (<Dial action>). Answered: the conversation is with people and the
    // call ends when they hang up. Not answered: the caller hears that someone will call back, and the
    // conversation stays in the inbox queue.
    both("/transfer", async (req, reply) => {
      const { telephony, params } = await verified(req);
      reply.type(telephony.markupType ?? "text/xml");
      const { transferId } = z.object({ transferId: z.string().min(1) }).parse(req.query);
      const result = (telephony.dialResultOf ?? dialResultOf)(params);
      // Not the end of the dial yet (Vonage reports each state): nothing changes and nothing is said.
      if (!result) return reply.code(204).send();
      const { status, talkSec } = result;
      const now = new Date();
      const attempt = await prisma.callTransfer.findUnique({ where: { id: transferId } });
      // A retried webhook changes nothing.
      if (attempt?.status === "INITIATED") {
        await prisma.callTransfer.update({ where: { id: attempt.id }, data: { status, talkSec, endedAt: now } });
        req.log.info({ transferId, status, talkSec }, "Call transfer ended");
        if (status === "COMPLETED" && attempt.conversationId) {
          const answeredAt = new Date(now.getTime() - (talkSec ?? 0) * 1000);
          const open = { conversationId: attempt.conversationId, endedAt: null };
          await prisma.$transaction([
            prisma.conversation.updateMany({ where: { id: attempt.conversationId, status: "WAITING_FOR_HUMAN" }, data: { status: "HUMAN_ACTIVE" } }),
            prisma.handoff.updateMany({ where: { ...open, acceptedAt: null }, data: { acceptedAt: answeredAt } }),
            prisma.handoff.updateMany({ where: { ...open, firstResponseAt: null }, data: { firstResponseAt: answeredAt } }),
          ]);
        }
      }
      if ((attempt?.status === "INITIATED" ? status : attempt?.status) === "COMPLETED") return telephony.hangUp ?? HANG_UP;
      return telephony.sayAndHangUp(TRANSFER_UNANSWERED);
    });
  });

  const stream = (socket: WebSocket, req: FastifyRequest) => {
    // Media arriving before the provider is known is buffered, then replayed to the session.
    const early: Buffer[] = [];
    const hold = (data: Buffer) => early.push(data);
    socket.on("message", hold);
    void (async () => {
      const v = ready();
      const { provider, connection = null } = providerParams.parse(req.params);
      const telephony = await providerOf(provider, connection);
      // Providers that sign nothing put a token in the stream URL (Exotel). Exotel's Voicebot applet drops the URL's
      // query and sends it as the start event's parameters instead, so a stream that admits itself is checked there.
      const verify = telephony.verifyStream;
      const urlOk = !verify || verify(v.publicUrl + req.url);
      if (!urlOk && !telephony.answersByStream) throw new Error("Invalid stream URL token");
      socket.off("message", hold);
      // Calls that reach the stream with no webhook first (Exotel): the start event names the call, which is one we
      // placed, or a new inbound call admitted like a webhook's (refused: the stream closes and the flow moves on).
      const admitByStream = async (event: { providerCallId: string; parameters: Record<string, string>; from?: string; to?: string }) => {
        if (!urlOk && !verify!(`${v.publicUrl}/?token=${encodeURIComponent(event.parameters.token ?? "")}`)) throw new Error("Invalid stream URL token");
        const placed = event.providerCallId
          ? await prisma.call.findFirst({ where: { providerCallId: event.providerCallId, provider: telephony.name, connectionId: connection } })
          : null;
        let callId = placed?.id;
        if (!callId) {
          // Exotel can leave "to" empty (its call log shows no TO): a connection with one number can only mean that one.
          let to = event.to ?? "";
          if (!to && connection) {
            const numbers = await prisma.phoneNumber.findMany({ where: { connectionId: connection, provider: telephony.name }, select: { number: true }, take: 2 });
            if (numbers.length === 1) to = numbers[0]!.number;
          }
          const admitted = await admit(telephony, connection, event.providerCallId, event.from ?? "", to);
          // The numbers as the provider sent them: a refusal is usually a "to" that is not the stored number.
          if ("refused" in admitted) throw new Error(`Inbound call refused (from "${event.from ?? ""}" to "${event.to ?? ""}"): ${admitted.refused}`);
          callId = admitted.call.id;
        }
        return { callId, token: streamToken(v.secret, callId) };
      };
      runCallSession(socket, {
        ...ai,
        bus,
        telephony,
        connectionId: connection,
        speech: speechFor,
        publicUrl: v.publicUrl,
        secret: v.secret,
        limits: voice.limits,
        log: req.log,
        recordings: (input) => saveRecording((organizationId) => voice.providers.storage(organizationId), input),
        // Phone calls are billed from the provider's status webhook; browser calls have none, so the session reports them.
        onEnded: (c, durationSec) => c.provider === "web" && recordCallUsage({ ...c, direction: "INBOUND" }, "web", null, durationSec, true),
        ...(telephony.answersByStream && { admit: admitByStream }),
      });
      for (const data of early) socket.emit("message", data);
    })().catch((err: unknown) => {
      req.log.warn({ err }, "Call stream refused");
      socket.close();
    });
  };
  app.get("/voice/:provider/stream", { websocket: true }, stream);
  app.get("/voice/:provider/c/:connection/stream", { websocket: true }, stream);

  // ---- Dashboard ----

  const employeeIn = async (scope: Tenant, employeeId: string) => {
    const employee = await prisma.aiEmployee.findFirst({ where: { id: employeeId, ...within(scope) }, select: { id: true } });
    if (!employee) throw httpError(404, "Employee not found");
  };
  const telephonyError = (err: unknown) => {
    if (err instanceof TelephonyError) return httpError(502, err.message);
    throw err;
  };

  /** What to give the trunk: our webhook addresses, with the provider's token where it needs one. */
  const sipUrlsOf = async (n: { provider: string; connectionId: string | null }) => {
    const telephony = await providerOf(n.provider, n.connectionId);
    const urls = ready().urls(telephony, n.connectionId);
    const given = telephony.webhookUrl ?? ((url: string) => url);
    return { voiceUrl: given(urls.inboundUrl), statusUrl: given(urls.statusUrl) };
  };

  app.get("/workspaces/:workspaceId/phone-numbers", async (req): Promise<PhoneNumberInfo[]> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    const numbers = await prisma.phoneNumber.findMany({ where: within(scope), orderBy: { createdAt: "asc" } });
    return Promise.all(numbers.map(async (n) => toNumber(n, n.via === "sip" ? await sipUrlsOf(n) : undefined)));
  });

  // Assigns a number the provider account owns to an employee, and points the number at us.
  app.post("/workspaces/:workspaceId/phone-numbers", async (req, reply): Promise<PhoneNumberInfo> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const body = addPhoneNumberSchema.parse(req.body);
    await employeeIn(scope, body.employeeId);
    if (await prisma.phoneNumber.findUnique({ where: { number: body.number } }))
      throw httpError(409, "This number is already assigned to an employee");
    const v = ready();
    // The connection named, else the organization's default phone connection, else the first platform account owning the number.
    const chosen = body.connectionId
      ? await prisma.providerConnection.findFirst({ where: { id: body.connectionId, organizationId: scope.organizationId, providerType: "telephony", status: "active" } })
      : await voice.providers.defaultOf(scope.organizationId, "telephony");
    if (body.connectionId && !chosen) throw httpError(400, "Unknown phone connection");
    const sip = body.via === "sip";
    // A SIP number is not checked against the provider account, so on the platform's account it could claim anyone's number.
    if (sip && !chosen) throw httpError(400, "SIP numbers need your own Twilio or Telnyx connection: connect one in Settings");
    const candidates: { telephony: TelephonyProvider; connectionId: string | null }[] = (chosen
      ? [{ telephony: await providerOf(chosen.providerId, chosen.id), connectionId: chosen.id }]
      : voice.telephony.map((telephony) => ({ telephony, connectionId: null }))
    ).filter((c) => !sip || SIP_PROVIDERS.includes(c.telephony.name));
    if (sip && candidates.length === 0) throw httpError(400, "SIP numbers need a Twilio or Telnyx connection");
    if (candidates.length === 0) throw httpError(503, "No phone provider: connect one in Settings, or configure one in the server's .env");
    let owner: { telephony: TelephonyProvider; connectionId: string | null; providerNumberId: string } | undefined;
    const refusals: string[] = [];
    for (const { telephony, connectionId } of candidates) {
      const urls = v.urls(telephony, connectionId);
      if (sip) {
        // The number is on the customer's carrier: nothing to point at us on the provider's side.
        owner = { telephony, connectionId, providerNumberId: "sip" };
        break;
      }
      try {
        const { providerNumberId } = await telephony.configureNumber(body.number, { voiceUrl: urls.inboundUrl, statusCallbackUrl: urls.statusUrl });
        owner = { telephony, connectionId, providerNumberId };
        break;
      } catch (err) {
        if (!(err instanceof TelephonyError)) throw err;
        refusals.push(err.message);
      }
    }
    if (!owner) throw httpError(502, refusals.join(". "));
    const created = await prisma.phoneNumber.create({
      data: {
        ...within(scope),
        employeeId: body.employeeId,
        number: body.number,
        provider: owner.telephony.name,
        connectionId: owner.connectionId,
        providerNumberId: owner.providerNumberId,
        greeting: body.greeting ?? DEFAULT_INBOUND_GREETING,
        createdBy: scope.userId,
        via: body.via,
      },
    });
    reply.code(201);
    return toNumber(created, sip ? await sipUrlsOf(created) : undefined);
  });

  // Opens a verification window: the caller phones the number and our line reads out a fresh code.
  app.post("/workspaces/:workspaceId/phone-numbers/:numberId/verify", async (req) => {
    const { workspaceId, numberId } = numberParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const number = await prisma.phoneNumber.findFirst({ where: { id: numberId, ...within(scope), via: "sip" } });
    if (!number) throw httpError(404, "SIP number not found");
    ready();
    if (!voice.credentialsKey) throw httpError(503, "Voice verification needs AI_CREDENTIALS_KEY");
    if (number.verifiedAt) throw httpError(409, "This number is already verified");
    const day = new Date().toISOString().slice(0, 10);
    const windows = number.verifyDay === day ? number.verifyWindows : 0;
    if (windows >= VERIFY_WINDOWS_PER_DAY) throw httpError(429, "Too many verification attempts today. Try again tomorrow.");
    const expiresAt = new Date(Date.now() + VERIFY_WINDOW_MS);
    // Compare-and-swap on the day's counter: two requests at once cannot both take the last window.
    const { count } = await prisma.phoneNumber.updateMany({
      where: { id: number.id, verifyWindows: number.verifyWindows, verifyDay: number.verifyDay },
      data: { verifyCodeSealed: sealKey(String(randomInt(0, 1_000_000)).padStart(6, "0"), voice.credentialsKey), verifyExpiresAt: expiresAt, verifyTries: 0, verifyWindows: windows + 1, verifyDay: day },
    });
    if (count === 0) throw httpError(429, "Too many verification attempts today. Try again tomorrow.");
    return { expiresAt: expiresAt.toISOString() };
  });

  app.post("/workspaces/:workspaceId/phone-numbers/:numberId/verify/confirm", async (req): Promise<PhoneNumberInfo> => {
    const { workspaceId, numberId } = numberParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const { code } = z.object({ code: z.string().trim().min(1).max(12) }).parse(req.body);
    const number = await prisma.phoneNumber.findFirst({ where: { id: numberId, ...within(scope), via: "sip" } });
    if (!number) throw httpError(404, "SIP number not found");
    ready();
    if (number.verifiedAt) return toNumber(number, await sipUrlsOf(number));
    if (!voice.credentialsKey) throw httpError(503, "Voice verification needs AI_CREDENTIALS_KEY");
    const restart = "Start the verification again";
    if (!number.verifyCodeSealed || !number.verifyExpiresAt || number.verifyExpiresAt <= new Date() || number.verifyTries > VERIFY_TRIES - 1) throw httpError(410, restart);
    // Counted before it is checked, so concurrent guesses cannot beat the limit.
    const { count } = await prisma.phoneNumber.updateMany({ where: { id: number.id, verifyTries: number.verifyTries }, data: { verifyTries: { increment: 1 } } });
    if (count === 0) throw httpError(409, "Try again");
    const given = Buffer.from(code);
    const want = Buffer.from(openKey(number.verifyCodeSealed, voice.credentialsKey));
    if (given.length !== want.length || !timingSafeEqual(given, want)) throw httpError(400, "Wrong code");
    const done = await prisma.phoneNumber.update({ where: { id: number.id }, data: { verifiedAt: new Date(), verifyCodeSealed: null, verifyExpiresAt: null, verifyTries: 0 } });
    return toNumber(done, await sipUrlsOf(done));
  });

  // Points the number at the current PUBLIC_URL again (a new ngrok address, for example).
  app.post("/workspaces/:workspaceId/phone-numbers/:numberId/reconnect", async (req): Promise<PhoneNumberInfo> => {
    const { workspaceId, numberId } = numberParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const number = await prisma.phoneNumber.findFirst({ where: { id: numberId, ...within(scope) } });
    if (!number) throw httpError(404, "Phone number not found");
    if (number.via === "sip") return toNumber(number, await sipUrlsOf(number));
    const v = ready();
    const telephony = await providerOf(number.provider, number.connectionId);
    const urls = v.urls(telephony, number.connectionId);
    await telephony.configureNumber(number.number, { voiceUrl: urls.inboundUrl, statusCallbackUrl: urls.statusUrl }).catch((err: unknown) => {
      throw telephonyError(err);
    });
    return toNumber(number);
  });

  // What callers hear first. Calls already ringing keep the greeting they started with.
  app.patch("/workspaces/:workspaceId/phone-numbers/:numberId", async (req): Promise<PhoneNumberInfo> => {
    const { workspaceId, numberId } = numberParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const body = updatePhoneNumberSchema.parse(req.body);
    const number = await prisma.phoneNumber.findFirst({ where: { id: numberId, ...within(scope) } });
    if (!number) throw httpError(404, "Phone number not found");
    const updated = await prisma.phoneNumber.update({ where: { id: number.id }, data: { greeting: body.greeting ?? DEFAULT_INBOUND_GREETING } });
    return toNumber(updated, updated.via === "sip" ? await sipUrlsOf(updated) : undefined);
  });

  // Stops answering the number. The provider keeps pointing it here; calls get "not in service".
  app.delete("/workspaces/:workspaceId/phone-numbers/:numberId", async (req, reply) => {
    const { workspaceId, numberId } = numberParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const { count } = await prisma.phoneNumber.deleteMany({ where: { id: numberId, ...within(scope) } });
    if (count === 0) throw httpError(404, "Phone number not found");
    return reply.code(204).send();
  });

  /**
   * Places an outbound call with the employee's published version. The caller has authorized the
   * tenant ids; `createdBy` is null for calls placed by a workflow. A workflow step passes an
   * `idempotencyKey`, and placing again with the same key returns the first call instead of dialing.
   */
  const placeCall = async (scope: Tenant & { createdBy: string | null; idempotencyKey?: string; workflowId?: string }, id: string, body: PlaceCall) => {
    if (scope.idempotencyKey) {
      const earlier = await prisma.call.findFirst({ where: { idempotencyKey: scope.idempotencyKey, ...within(scope) } });
      if (earlier?.providerCallId) return earlier;
      if (earlier?.status === "FAILED") throw httpError(409, earlier.error ?? "The call could not be placed");
      // The row exists but the provider never confirmed: the earlier try stopped while dialing.
      if (earlier)
        throw httpError(409, "An earlier try stopped while placing this call, so it may have been placed. Check the employee's calls, then retry the run.");
    }
    await employeeIn(scope, id);
    const version = await liveVersion(id, body.to);
    if (!version) throw httpError(409, "Publish this employee and make sure it is active before it makes calls");
    const mine = { employeeId: id, ...within(scope), ...(body.phoneNumberId && { id: body.phoneNumberId }) };
    // The default is the oldest number that may call; unverified SIP numbers only when nothing else exists (then they are refused below).
    const from =
      (!body.phoneNumberId && (await prisma.phoneNumber.findFirst({ where: { ...mine, OR: [{ via: "account" }, { verifiedAt: { not: null } }] }, orderBy: { createdAt: "asc" } }))) ||
      (await prisma.phoneNumber.findFirst({ where: mine, orderBy: { createdAt: "asc" } }));
    if (!from) throw httpError(400, "Give this employee a phone number before it makes calls");
    if (from.via === "sip" && !from.verifiedAt) throw httpError(409, REFUSE_UNVERIFIED);
    const v = ready();
    const telephony = await providerOf(from.provider, from.connectionId);
    const urls = v.urls(telephony, from.connectionId);
    // A delegated provider's own agent talks: no speech providers needed.
    const speech = telephony.delegated ? null : await speechFor({ ...within(scope), employeeId: id, workflowId: scope.workflowId ?? null });
    if (speech && (!speech.stt?.open || !speech.tts))
      throw httpError(503, "No live speech recognition or speech synthesis is configured: connect them in Settings, or in the server's .env");
    if (await suspended(scope.organizationId)) throw httpError(409, SUSPENDED_MESSAGE);
    const refused = await ai.planLimits?.(scope.organizationId, ["voiceMinutes"]);
    if (refused) throw httpError(402, refused);

    const customerId = await ai.memory(scope).identify(scope, body.to);
    // A lead's details are remembered on the customer, so our own runtime recalls them on this call (and the inbox shows the name).
    const lead = Object.entries(LEAD_FACTS).flatMap(([key, [category, fact]]) => (body.context?.[key] ? [{ category, key: fact, value: body.context[key] }] : []));
    if (customerId && lead.length > 0) await prisma.$transaction(factWrites(customerId, lead, null));
    const greeting = greetingFor(body.greeting ?? DEFAULT_OUTBOUND_GREETING, version);
    // Voicemail detection only when the employee does something about a machine and the provider can detect one. Stored
    // on the call, so its session waits to know who answered before it speaks.
    const detectVoicemail = configOf(version).calls.voicemail.action !== "continue" && !!telephony.answeredByOf;
    const call = await prisma.call.create({
      data: {
        ...within(scope),
        employeeId: id,
        employeeVersion: version.number,
        customerId,
        direction: "OUTBOUND",
        status: "QUEUED",
        from: from.number,
        to: body.to,
        provider: telephony.name,
        connectionId: from.connectionId,
        workflowId: scope.workflowId ?? null,
        greeting,
        machineDetection: detectVoicemail,
        createdBy: scope.createdBy,
        idempotencyKey: scope.idempotencyKey,
        ...(body.context && { context: body.context }),
        participants: {
          create: [
            { role: "CUSTOMER", phoneNumber: body.to, customerId },
            { role: "EMPLOYEE", phoneNumber: from.number, employeeId: id },
          ],
        },
      },
    });
    try {
      const { providerCallId } = await telephony.placeCall({
        to: body.to,
        from: from.number,
        streamUrl: urls.streamUrl,
        parameters: { callId: call.id, token: streamToken(v.secret, call.id) },
        statusCallbackUrl: `${urls.statusUrl}?callId=${call.id}`,
        answerUrl: `${urls.answerUrl}?callId=${call.id}`,
        timeLimitSec: Math.round(voice.limits.maxCallMs / 1000) + 60,
        fromNumberId: from.providerNumberId,
        ...(from.via === "sip" && { sip: true as const }),
        context: { employee_name: version.name, greeting, ...body.context },
        ...(detectVoicemail && { machineDetection: { callbackUrl: `${urls.amdUrl}?callId=${call.id}` } }),
      });
      return await prisma.call.update({ where: { id: call.id }, data: { providerCallId } });
    } catch (err) {
      await prisma.call.update({
        where: { id: call.id },
        data: { status: "FAILED", endedAt: new Date(), error: err instanceof Error ? err.message : "The call could not be placed" },
      });
      throw telephonyError(err);
    }
  };

  app.post("/workspaces/:workspaceId/employees/:id/calls", async (req, reply): Promise<CallSummary> => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const body = placeCallSchema.parse(req.body);
    const placed = await placeCall({ ...within(scope), createdBy: scope.userId }, id, body);
    reply.code(201);
    return toSummary(placed);
  });

  /**
   * A browser call (widget Call button, dashboard Test call): the Call row and the token the browser's media stream
   * presents. No phone leg, so `admit` is not used: its plan and suspension checks are repeated here.
   * `draft` runs the employee's latest saved version, which need not be published.
   */
  // `limit` runs inside the transaction that creates the call, under a lock per employee, so parallel requests are
  // counted one after another and none slips past it.
  const webCall = async (
    scope: Tenant,
    employeeId: string,
    o: { version: "draft" | "published"; from: string; customerId: string | null; limit?: (tx: Prisma.TransactionClient) => Promise<void> },
  ) => {
    const v = ready();
    await employeeIn(scope, employeeId);
    if (await suspended(scope.organizationId)) throw httpError(409, SUSPENDED_MESSAGE);
    const refused = await ai.planLimits?.(scope.organizationId, ["voiceMinutes"]);
    if (refused) throw httpError(402, refused);
    const version =
      o.version === "draft"
        ? await prisma.aiEmployeeVersion.findFirst({ where: { employeeId }, orderBy: { number: "desc" } })
        : await liveVersion(employeeId, o.from);
    if (!version) throw httpError(409, "Publish this employee and make sure it is active before it takes calls");
    const speech = await speechFor({ ...within(scope), employeeId, workflowId: null });
    if (!speech.stt?.open || !speech.tts) throw httpError(503, "No live speech recognition or speech synthesis is configured: connect them in Settings, or in the server's .env");
    const telephony = await providerOf("web", null);
    const call = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`web-call:${employeeId}`}))`;
      await o.limit?.(tx);
      return tx.call.create({
      data: {
        ...within(scope),
        employeeId,
        employeeVersion: version.number,
        customerId: o.customerId,
        direction: "INBOUND",
        status: "RINGING",
        from: o.from,
        to: "web",
        provider: "web",
        greeting: greetingFor(DEFAULT_INBOUND_GREETING, version),
        participants: { create: [{ role: "CUSTOMER", phoneNumber: o.from, customerId: o.customerId }, { role: "EMPLOYEE", phoneNumber: "web", employeeId }] },
      },
      });
    });
    // A browser that never connects (microphone refused, tab closed) would leave the call ringing for ever.
    // shortcut: the timer lives in this process and is lost on a restart; sweep stale RINGING web calls if that matters.
    setTimeout(
      () => void prisma.call.updateMany({ where: { id: call.id, status: "RINGING" }, data: { status: "NO_ANSWER", endedAt: new Date() } }).catch(() => {}),
      voice.webRingMs ?? 60_000,
    ).unref();
    return { callId: call.id, streamUrl: v.urls(telephony, null).streamUrl, token: streamToken(v.secret, call.id) };
  };

  app.post("/workspaces/:workspaceId/employees/:id/test-call", async (req) => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    const { version } = testCallSchema.parse(req.body);
    return webCall(within(scope), id, { version, from: `web:${scope.userId}`, customerId: null });
  });

  app.get("/workspaces/:workspaceId/calls", async (req): Promise<CallPage> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const { employeeId, direction, status, from, to, q, callListId, ...paging } = listCallsQuery.parse(req.query);
    const scope = await inWorkspace(member(req), workspaceId);
    // A cursor only continues the list it came from: same workspace and filters.
    const k = keysetQuery(paging, pagingContext(scope.workspaceId, employeeId, direction, status, from?.toISOString(), to?.toISOString(), q, callListId), "date", "createdAt");
    const digits = q?.replace(/\D/g, "");
    const calls = await prisma.call.findMany({
      where: {
        AND: [
          within(scope),
          { employeeId, direction, status, ...((from || to) && { createdAt: { ...(from && { gte: from }), ...(to && { lt: to }) } }) },
          digits ? { OR: [{ to: { contains: digits } }, { from: { contains: digits } }] } : {},
          callListId ? { callListEntry: { callListId } } : {},
          k.where,
        ],
      },
      include: { recording: { select: { id: true } } },
      orderBy: [{ createdAt: k.order }, { id: k.order }],
      take: k.take,
    });
    const { page, nextCursor, prevCursor } = k.page(calls, (c) => c.createdAt);
    const names = await namesFor(within(scope), page);
    return { data: page.map((c) => toSummary(c, names(c))), nextCursor, prevCursor };
  });

  app.get("/workspaces/:workspaceId/calls/:callId", async (req): Promise<CallDetail> => {
    const { workspaceId, callId } = callParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    const call = await prisma.call.findFirst({
      where: { id: callId, ...within(scope) },
      include: {
        participants: true,
        transcript: { orderBy: { offsetMs: "asc" } },
        transfers: { orderBy: { createdAt: "asc" } },
        recording: { select: { id: true, channels: true } },
      },
    });
    if (!call) throw httpError(404, "Call not found");
    const [names, conversation] = await Promise.all([
      namesFor(within(scope), [call]),
      call.conversationId ? prisma.customerConversation.findUnique({ where: { conversationId: call.conversationId }, select: { summary: true } }) : null,
    ]);
    return {
      ...toSummary(call, names(call)),
      employeeVersion: call.employeeVersion,
      participants: call.participants.map((p) => ({ role: p.role, phoneNumber: p.phoneNumber, customerId: p.customerId, employeeId: p.employeeId })),
      transcript: call.transcript.map((t) => ({ speaker: t.speaker, text: t.text, offsetMs: t.offsetMs, interrupted: t.interrupted })),
      transfers: call.transfers.map(toTransferRecord),
      summary: conversation?.summary || null,
      routing: (call.routing as RoutingOutcome | null) ?? null,
      metadata: (call.metadata as Record<string, unknown> | null) ?? null,
      recordingChannels: call.recording?.channels ?? null,
    };
  });

  // The call's recording as a WAV file. Members listen; it may hold personal data, so it is never cached.
  app.get("/workspaces/:workspaceId/calls/:callId/recording", async (req, reply) => {
    const { workspaceId, callId } = callParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    const recording = await prisma.callRecording.findFirst({ where: { callId, ...within(scope) } });
    if (!recording) throw httpError(404, "This call has no recording");
    const audio =
      recording.content ??
      (recording.storageConnectionId && recording.storageKey
        ? await (await voice.providers.storageById(scope.organizationId, recording.storageConnectionId)).get(recording.storageKey)
        : null);
    if (!audio) throw httpError(404, "This call has no recording");
    const ours = recording.contentType === "audio/basic";
    const contentType = ours ? "audio/wav" : recording.contentType;
    return reply
      .header("content-type", contentType)
      .header("cache-control", "private, no-store")
      .header("content-disposition", `inline; filename="call-${callId}.${extensionOf(contentType)}"`)
      .send(ours ? wavFromMuLaw(Buffer.from(audio)) : Buffer.from(audio));
  });

  // Admins delete a recording (the transcript stays).
  app.delete("/workspaces/:workspaceId/calls/:callId/recording", async (req, reply) => {
    const { workspaceId, callId } = callParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const recording = await prisma.callRecording.findFirst({ where: { callId, ...within(scope) } });
    if (!recording) throw httpError(404, "This call has no recording");
    if (recording.storageConnectionId && recording.storageKey) {
      const storage = await voice.providers.storageById(scope.organizationId, recording.storageConnectionId);
      await storage.delete(recording.storageKey);
    }
    await prisma.callRecording.delete({ where: { id: recording.id } });
    return reply.code(204).send();
  });

  // Whether the employee records its calls. Takes effect on the next call; not versioned, like its phone numbers.
  const recordingSetting = "/workspaces/:workspaceId/employees/:id/call-recording";
  const employeeOf = async (scope: { organizationId: string; workspaceId: string }, id: string) => {
    const employee = await prisma.aiEmployee.findFirst({ where: { id, ...within(scope) }, select: { id: true, recordCalls: true } });
    if (!employee) throw httpError(404, "Employee not found");
    return employee;
  };
  app.get(recordingSetting, async (req): Promise<CallRecordingSetting> => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const employee = await employeeOf(await inWorkspace(member(req), workspaceId), id);
    return { enabled: employee.recordCalls };
  });
  app.put(recordingSetting, async (req): Promise<CallRecordingSetting> => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const { enabled } = callRecordingSettingSchema.parse(req.body);
    const employee = await employeeOf(scope, id);
    await prisma.aiEmployee.update({ where: { id: employee.id }, data: { recordCalls: enabled } });
    return { enabled };
  });

  // The employee's own background loop, for ambient "custom". Takes effect on the next call; not versioned.
  const ambientPath = "/workspaces/:workspaceId/employees/:id/ambient";
  const secondsOf = (bytes: number | null): AmbientAudio => ({ seconds: bytes === null ? null : Math.round((bytes / SAMPLE_RATE) * 10) / 10 });
  app.get(ambientPath, async (req): Promise<AmbientAudio> => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    const employee = await employeeOf(scope, id);
    const row = await prisma.employeeAmbientAudio.findFirst({ where: { employeeId: employee.id, ...within(scope) }, select: { audio: true } });
    return secondsOf(row ? row.audio.length : null);
  });
  void app.register(async (upload) => {
    await upload.register(multipart, { limits: { files: 1, fileSize: AMBIENT_MAX_BYTES + 1, fields: 0 } });
    upload.put(ambientPath, async (req): Promise<AmbientAudio> => {
      const { workspaceId, id } = employeeParams.parse(req.params);
      const scope = await inWorkspace(admin(req), workspaceId);
      const employee = await employeeOf(scope, id);
      const part = await req.file();
      if (!part) throw httpError(400, "Upload a WAV file");
      // Counted as it arrives, so an oversized upload stops at the limit instead of filling memory.
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of part.file as AsyncIterable<Buffer>) {
        total += chunk.length;
        if (total > AMBIENT_MAX_BYTES) throw httpError(413, "The WAV file can be at most 2 MB");
        chunks.push(chunk);
      }
      let loop: Buffer;
      try {
        loop = loopFromWav(Buffer.concat(chunks));
      } catch (err) {
        if (err instanceof AmbientError) throw httpError(400, err.message);
        throw err;
      }
      const audio = new Uint8Array(loop);
      await prisma.employeeAmbientAudio.upsert({ where: { employeeId: employee.id }, create: { ...within(scope), employeeId: employee.id, audio }, update: { audio, createdAt: new Date() } });
      return secondsOf(loop.length);
    });
  });
  app.delete(ambientPath, async (req, reply) => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const employee = await employeeOf(scope, id);
    await prisma.employeeAmbientAudio.deleteMany({ where: { employeeId: employee.id, ...within(scope) } });
    return reply.code(204).send();
  });

  return { placeCall, webCall };
}
