import multipart from "@fastify/multipart";
import { ROLLOUT_INCLUDE, servedVersion, type SavedNotice } from "@workforce/agent-runtime";
import type { AIProvider, EmbeddingProvider, Route } from "@workforce/ai-provider";
import { prisma, type Prisma } from "@workforce/database";
import { factWrites, validFact, type MemoryService } from "@workforce/memory";
import {
  addPhoneNumberSchema,
  BRIDGE_AFTER_CALL,
  type BridgeCall,
  bridgeCallSchema,
  type RoutingOutcome,
  AMBIENT_MAX_BYTES,
  type AmbientAudio,
  DEFAULT_INBOUND_GREETING,
  DEFAULT_OUTBOUND_GREETING,
  LANGUAGES,
  placeCallSchema,
  type CallDetail,
  type CallEventType,
  isWhatsAppSip,
  normalizeCustomerId,
  latencyOf,
  type CallPage,
  listCallsQuery,
  callFiltersQuery,
  type CallFilters,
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
import { dialResultOf, ENDED_STATUSES, exotelNumber, HANG_UP, numberFromSipUri, TelephonyError, type DelegatedReport, type TelephonyProvider } from "@workforce/telephony";
import { safeFetch } from "@workforce/tools";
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
import { recordingNotice, runCallSession, streamToken, type VoiceLimits } from "./session.ts";
import { assertConsent } from "../call-consents.ts";
import { healthOf } from "../number-health.ts";
import { askRouting, monoWav, recordingLinkValid, speechSegments, splitWav } from "./bridge.ts";
import { assertPublicBaseUrl } from "../ai.ts";
import { newWebhookSecret } from "../public/webhooks.ts";
import { toCsv } from "../csv.ts";
import { demoLinkOfCall } from "../channels/virtual.ts";

/** Everything voice needs from outside. Missing pieces make voice routes answer 503, naming them. */
export type VoiceConfig = {
  /** The platform's phone providers, the default first. Each number belongs to one, or to an organization's connection. */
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
  /** The network routing webhooks are asked over; safeFetch (public https only) by default. Tests pass a fake. */
  routingFetch?: typeof fetch;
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
  provider: n.provider,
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
/** The calls of a workspace that match the call log's filters. */
export function callsWhere(scope: { organizationId: string; workspaceId: string }, f: CallFilters): Prisma.CallWhereInput {
  const digits = f.q?.replace(/\D/g, "");
  const [key, ...rest] = f.variable?.split("=") ?? [];
  const value = rest.join("=");
  return {
    AND: [
      within(scope),
      { employeeId: f.employeeId, direction: f.direction, status: f.status, mode: f.mode, leadStatus: f.leadStatus, sentiment: f.sentiment },
      f.from || f.to ? { createdAt: { ...(f.from && { gte: f.from }), ...(f.to && { lt: f.to }) } } : {},
      f.minSec !== undefined || f.maxSec !== undefined ? { durationSec: { ...(f.minSec !== undefined && { gte: f.minSec }), ...(f.maxSec !== undefined && { lte: f.maxSec }) } } : {},
      digits ? { OR: [{ to: { contains: digits } }, { from: { contains: digits } }] } : {},
      f.callListId ? { callListEntry: { callListId: f.callListId } } : {},
      f.transferred ? { transfers: { some: {} } } : {},
      f.quality === "failed" ? { conversation: { evaluations: { some: { status: "COMPLETED", passed: false } } } } : {},
      f.quality === "passed" ? { conversation: { evaluations: { some: { status: "COMPLETED", passed: true }, none: { status: "COMPLETED", passed: false } } } } : {},
      // Variables keep their type (3, true); the filter is text, so it matches the value written any of those ways.
      key
        ? {
            OR: [
              { variables: { path: [key], equals: value } },
              ...(value.trim() !== "" && Number.isFinite(Number(value)) ? [{ variables: { path: [key], equals: Number(value) } }] : []),
              ...(value === "true" || value === "false" ? [{ variables: { path: [key], equals: value === "true" } }] : []),
            ],
          }
        : {},
    ],
  };
}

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
  leadStatus: (c.leadStatus as CallSummary["leadStatus"]) ?? null,
  sentiment: (c.sentiment as CallSummary["sentiment"]) ?? null,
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

/** Bridge calls: how long the dialed person's phone rings. */
const BRIDGE_RING_SEC = 20;
/** What a caller hears when nobody took a bridge call and the number's fallback is a message (no AI). */
const BRIDGE_CALLBACK = "Sorry, no one could take your call right now. We will call you back shortly. Goodbye.";
/** What the salesperson hears when the lead of a click-to-call did not answer. */
const LEAD_UNANSWERED = "The customer did not answer. Goodbye.";
const NO_BRIDGE = (name: string) => `${name} cannot bridge calls: use a Twilio, SignalWire, Telnyx, Plivo, Vonage or Exotel number`;

/** Starts a browser call: the call's id, the media stream's address and the token it presents. */
export type WebCall = (scope: { organizationId: string; workspaceId: string }, employeeId: string, o: { version: "draft" | "published"; from: string; customerId: string | null; limit?: (tx: Prisma.TransactionClient) => Promise<void>; metadata?: Prisma.InputJsonObject }) => Promise<{ callId: string; streamUrl: string; token: string }>;

export function voiceRoutes(app: FastifyInstance, authenticate: Authenticate, voice: VoiceConfig, ai: Ai, bus: CallBus) {
  const { member, admin, inWorkspace } = guards(authenticate);
  monitorRoutes(app, authenticate, voice, bus);

  /** Refuses a new call: 402 without minutes or money, 429 while every line of the plan is in use (call lists try again later). */
  // shortcut: two calls starting at the same moment can both take the last line; claim lines in one statement if that matters
  const roomForCall = async (organizationId: string) => {
    const refused = await ai.planLimits?.(organizationId, ["voiceMinutes"]);
    if (refused) throw httpError(402, refused);
    const busy = await ai.planLimits?.(organizationId, ["concurrentCalls"]);
    if (busy) throw httpError(429, busy);
  };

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
          recordingUrl: `${publicUrl}${path}/recording`,
          noticeUrl: `${publicUrl}${path}/notice`,
          bridgeAnswerUrl: `${publicUrl}${path}/bridge-answer`,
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
  type Turn = { speaker: "CUSTOMER" | "EMPLOYEE" | "SALESPERSON"; text: string; offsetMs: number };
  /** `learn`: customer memory (and so the summary) in the background, awaited (bridge calls send call.completed after it), or not at all. */
  const saveReport = async (call: Prisma.CallGetPayload<object>, report: { summary: string; turns: Turn[] } | DelegatedReport, log: FastifyBaseLogger, learn: "background" | "await" | "skip" = "background") => {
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
            demoLinkId: await demoLinkOfCall(call),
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
            // The salesperson is a person, written like an agent's message in the inbox.
            role: t.speaker === "CUSTOMER" ? ("USER" as const) : t.speaker === "SALESPERSON" ? ("AGENT" as const) : ("ASSISTANT" as const),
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
    if (learn === "skip") return;
    const said = (customer: boolean) =>
      report.turns
        .filter((t) => customer === (t.speaker === "CUSTOMER"))
        .map((t) => t.text)
        .join("\n");
    const learning = ai
      .memory(scope)
      .remember({ ...scope, customerId: call.customerId, conversationId: saved.id, customerMessage: said(true), reply: said(false) })
      .catch((err: unknown) => log.error({ err, callId: call.id }, "Updating customer memory failed"));
    if (learn === "await") await learning;
  };

  const liveVersion = async (employeeId: string, customer: string) => {
    const employee = await prisma.aiEmployee.findUnique({ where: { id: employeeId }, include: { publishedVersion: true, ...ROLLOUT_INCLUDE } });
    return employee?.status === "ACTIVE" && employee.publishedVersion ? servedVersion(employee.publishedVersion, employee.activeRollout, customer) : null;
  };

  /**
   * Takes an inbound call to one of our numbers: the Call row (once per provider call id, since providers retry), or
   * what the caller should hear instead. The number must be on the account the call came in on.
   */
  const admit = async (telephony: TelephonyProvider, connectionId: string | null, sid: string, from: string, to: string): Promise<{ refused: string } | { call: Prisma.CallGetPayload<object>; number: Prisma.PhoneNumberGetPayload<object>; aiReady: boolean }> => {
    to = numberFromSipUri(to);
    // Calls from WhatsApp arrive over SIP from Meta: the caller is the WhatsApp user in the From header.
    const via = isWhatsAppSip(from) ? "whatsapp" : null;
    if (via) {
      from = numberFromSipUri(from.match(/<([^>]+)>/)?.[1] ?? from);
      // Meta's To is the WhatsApp business number: the channel that has it as its number names the phone number that answers.
      // displayNumber is typed by the admin and not verified, so an ambiguous match is refused, and a match counts only when
      // its answering number is on the account the call arrived on.
      const wa = normalizeCustomerId(to);
      const channels = (await prisma.employeeChannel.findMany({ where: { kind: "whatsapp", enabled: true, config: { path: ["displayNumber"], equals: wa } } })).filter(
        (c) => (c.config as { calling?: { enabled?: boolean } }).calling?.enabled,
      );
      if (channels.length > 1) return { refused: "This number is not in service." };
      const channel = channels[0];
      const answering = (channel?.config as { calling?: { phoneNumberId?: string } } | undefined)?.calling;
      const mapped = channel && answering ? await prisma.phoneNumber.findFirst({ where: { id: answering.phoneNumberId, organizationId: channel.organizationId, workspaceId: channel.workspaceId, provider: telephony.name, connectionId } }) : null;
      if (mapped) to = mapped.number;
    }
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
    const bridge = number.routing === "bridge";
    const version = await liveVersion(number.employeeId, from);
    // A bridge number needs no AI to bridge: whether the employee could answer decides only the fallback.
    if (!version && !bridge) return { refused: "Sorry, no one is available to take your call right now. Please try again later." };
    const speech = version ? await speechFor({ organizationId: number.organizationId, workspaceId: number.workspaceId, employeeId: number.employeeId, workflowId: null }) : null;
    const speechReady = !!speech?.stt?.open && !!speech.tts;
    if (!speechReady && !bridge) return { refused: "Sorry, this line is not set up to take calls yet. Please try again later." };
    // Plan limits (Phase 16): no new calls once the period's voice minutes are used up; a call in progress finishes.
    if (await ai.planLimits?.(number.organizationId, ["voiceMinutes"])) return { refused: "Sorry, this line cannot take calls right now. Please try again later." };

    // The provider retries webhooks; one call row per call.
    let call = await prisma.call.findUnique({ where: { providerCallId: sid } });
    if (!call) {
      if (await ai.planLimits?.(number.organizationId, ["concurrentCalls"])) return { refused: "All our lines are busy right now. Please try again in a few minutes." };
      const scope = { organizationId: number.organizationId, workspaceId: number.workspaceId };
      const customerId = from ? await ai.memory(scope).identify(scope, from) : null;
      call = await prisma.call.create({
        data: {
          ...scope,
          employeeId: number.employeeId,
          employeeVersion: version?.number ?? (await latestVersionNumber(number.employeeId)),
          customerId,
          direction: "INBOUND",
          status: "RINGING",
          from,
          to,
          provider: telephony.name,
          connectionId,
          providerCallId: sid,
          greeting: version ? greetingFor(number.greeting, version) : "",
          mode: bridge ? "bridge" : "ai",
          via,
          participants: {
            create: [
              { role: "CUSTOMER", phoneNumber: from, customerId },
              { role: "EMPLOYEE", phoneNumber: to, employeeId: number.employeeId },
            ],
          },
        },
      });
    }
    return { call, number, aiReady: !!version && speechReady };
  };

  const latestVersionNumber = async (employeeId: string) =>
    (await prisma.aiEmployeeVersion.findFirst({ where: { employeeId }, orderBy: { number: "desc" }, select: { number: true } }))?.number ?? 1;

  /** The recording notice in the language of the employee version the call is on. */
  const noticeFor = async (call: { employeeId: string; employeeVersion: number }) => {
    const version = await prisma.aiEmployeeVersion.findFirst({ where: { employeeId: call.employeeId, number: call.employeeVersion }, select: { language: true } });
    return recordingNotice(version?.language ?? "en");
  };

  /** The number a bridge call came in on or went out from, for its settings. */
  const bridgeNumberOf = (call: { direction: string; from: string; to: string }) => prisma.phoneNumber.findUnique({ where: { number: call.direction === "INBOUND" ? call.to : call.from } });

  /** The markup that dials the bridge leg: the notice, the dial with its whisper, and the two-channel recording. */
  const bridgeAnswer = async (telephony: TelephonyProvider, connectionId: string | null, call: Prisma.CallGetPayload<object>, transfer: { id: string; to: string }) => {
    const urls = ready().urls(telephony, connectionId);
    return telephony.bridgeMarkup!({
      to: transfer.to,
      notice: await noticeFor(call),
      actionUrl: `${urls.transferUrl}?transferId=${transfer.id}`,
      recordingUrl: `${urls.recordingUrl}?callId=${call.id}`,
      whisperUrl: `${urls.noticeUrl}?callId=${call.id}`,
      timeoutSec: BRIDGE_RING_SEC,
    });
  };

  /**
   * The "call back" task of a bridge call nobody took (fallback "message"): a voice conversation waiting in the inbox
   * queue, with a missed_call handoff. Once per call.
   */
  const logMissedCall = async (call: Prisma.CallGetPayload<object>) => {
    if (call.conversationId) return;
    const scope = { organizationId: call.organizationId, workspaceId: call.workspaceId };
    const saved = await prisma
      .$transaction(async (tx) => {
        const conversation = await tx.conversation.create({
          data: {
            ...scope,
            employeeId: call.employeeId,
            channel: "voice",
            title: `Missed call from ${call.from}`,
            createdBy: "voice",
            status: "WAITING_FOR_HUMAN",
            ...(call.customerId && { customer: { create: { customerId: call.customerId } } }),
          },
        });
        const { count } = await tx.call.updateMany({ where: { id: call.id, conversationId: null }, data: { conversationId: conversation.id } });
        if (count === 0) throw new AlreadySaved();
        await tx.handoff.create({
          data: { ...scope, conversationId: conversation.id, employeeId: call.employeeId, trigger: "missed_call", reason: `Nobody took the call to ${call.to}. Call ${call.from} back.` },
        });
        return conversation;
      })
      .catch((err: unknown) => {
        if (err instanceof AlreadySaved) return null;
        throw err;
      });
    if (saved) ai.onSaved?.({ ...scope, employeeId: call.employeeId, conversationId: saved.id });
  };

  /**
   * Nobody is bridged (webhook failed, no number, no answer): the number's fallback. "ai" (when the employee can take
   * calls): the call joins our media stream like any AI call; "message": the callback message and a callback task.
   */
  const runFallback = async (
    telephony: TelephonyProvider,
    connectionId: string | null,
    call: Prisma.CallGetPayload<object>,
    o: { aiReady: boolean; routing?: RoutingOutcome; log: FastifyBaseLogger },
  ) => {
    const number = await bridgeNumberOf(call);
    const fallback = number?.bridgeFallback === "ai" && o.aiReady ? "ai" : "message";
    const routing = { ...((o.routing ?? call.routing ?? {}) as object), fallback } as Prisma.InputJsonValue;
    // An AI fallback ends like any AI call; a message ends here. Either way there is no bridge recording to wait for.
    await prisma.call.update({ where: { id: call.id }, data: { routing, processedAt: new Date() } });
    o.log.info({ callId: call.id, fallback }, "Bridge fallback");
    const v = ready();
    if (fallback === "ai") return telephony.connectToStream(v.urls(telephony, connectionId).streamUrl, { callId: call.id, token: streamToken(v.secret, call.id) });
    await logMissedCall(call);
    // Exotel's Connect applet takes JSON: no number moves the flow on to its next applet.
    if (telephony.name === "exotel") return JSON.stringify({ destination: { numbers: [] } });
    return telephony.sayAndHangUp(BRIDGE_CALLBACK);
  };

  /** Inbound on a bridge number: ask the routing webhook, then bridge, or run the fallback. Provider retries reuse the first answer. */
  const bridgeInbound = async (
    telephony: TelephonyProvider,
    connectionId: string | null,
    admitted: { call: Prisma.CallGetPayload<object>; number: Prisma.PhoneNumberGetPayload<object>; aiReady: boolean },
    log: FastifyBaseLogger,
  ) => {
    const { call, number } = admitted;
    const earlier = await prisma.callTransfer.findFirst({ where: { callId: call.id }, orderBy: { createdAt: "desc" } });
    if (earlier?.status === "INITIATED" && telephony.bridgeMarkup) return bridgeAnswer(telephony, connectionId, call, earlier);
    if (earlier || call.routing) return runFallback(telephony, connectionId, call, { aiReady: admitted.aiReady, log });
    let routing: RoutingOutcome;
    let answer: Awaited<ReturnType<typeof askRouting>> | null = null;
    if (!telephony.bridgeMarkup || !number.routingUrl || !number.routingSecretSealed || !voice.credentialsKey) {
      routing = { outcome: "error", latencyMs: 0 };
      log.warn({ callId: call.id }, telephony.bridgeMarkup ? "Bridge number has no routing webhook or secret" : NO_BRIDGE(telephony.name));
    } else {
      const profile = call.customerId ? await prisma.customerProfile.findUnique({ where: { customerId: call.customerId }, select: { name: true } }) : null;
      answer = await askRouting({
        url: number.routingUrl,
        secret: openKey(number.routingSecretSealed, voice.credentialsKey),
        fetch: voice.routingFetch ?? safeFetch,
        body: { event: "call.routing", callId: call.id, from: call.from, to: call.to, customer: call.customerId ? { id: call.customerId, ...(profile?.name && { name: profile.name }) } : null },
      });
      routing = { outcome: answer.outcome, latencyMs: answer.latencyMs, ...(answer.status !== undefined && { status: answer.status }) };
    }
    if (answer?.outcome !== "bridge") return runFallback(telephony, connectionId, call, { aiReady: admitted.aiReady, routing, log });
    const bridged = answer;
    const transfer = await prisma.$transaction(async (tx) => {
      await tx.call.update({ where: { id: call.id }, data: { routing: routing as Prisma.InputJsonValue, ...(bridged.metadata && { metadata: bridged.metadata as Prisma.InputJsonValue }) } });
      await tx.callParticipant.create({ data: { callId: call.id, role: "SALESPERSON", phoneNumber: bridged.to } });
      return tx.callTransfer.create({ data: { organizationId: call.organizationId, workspaceId: call.workspaceId, callId: call.id, to: bridged.to, salespersonId: bridged.salespersonId } });
    });
    return bridgeAnswer(telephony, connectionId, call, transfer);
  };

  /**
   * A bridge call's recording: stored, then (per the number's setting) transcribed per person and summarized, then the
   * call is marked processed so call.completed goes out. In the background, retried like delegated recordings.
   * shortcut: retries live in this process and are lost on a restart (call.completed then goes out 15 minutes after the
   * call without a recording); move to a queued job if recordings go missing.
   */
  const processing = new Set<string>();
  const processBridgeRecording = (telephony: TelephonyProvider, callId: string, url: string, log: FastifyBaseLogger) => {
    if (processing.has(callId) || !telephony.fetchRecording) return;
    processing.add(callId);
    const RETRY_AFTER_MS = [30_000, 120_000, 600_000];
    const done = () => processing.delete(callId);
    const attempt = async (i: number): Promise<void> => {
      const call = await prisma.call.findUnique({ where: { id: callId }, include: { recording: { select: { id: true } } } });
      if (!call || call.recording) return void done(); // a retried webhook: already saved
      let file: { audio: Buffer; contentType: string };
      try {
        file = await telephony.fetchRecording!(url);
      } catch (err) {
        if (i >= RETRY_AFTER_MS.length) {
          done();
          await prisma.call.update({ where: { id: callId }, data: { processedAt: new Date() } });
          return log.warn({ err, callId }, "Bridge recording not saved");
        }
        setTimeout(
          () =>
            void attempt(i + 1).catch((e: unknown) => {
              done();
              log.warn({ err: e, callId }, "Bridge recording not saved");
            }),
          RETRY_AFTER_MS[i]!,
        ).unref();
        return;
      }
      try {
        const split = splitWav(file.audio);
        const durationMs = split ? Math.round((split.channels[0]!.length / split.sampleRate) * 1000) : (call.durationSec ?? 0) * 1000;
        await saveRecording((organizationId) => voice.providers.storage(organizationId), {
          organizationId: call.organizationId,
          workspaceId: call.workspaceId,
          callId,
          audio: file.audio,
          durationMs,
          contentType: file.contentType,
          channels: split?.channels.length ?? 2,
        });
        const after = (await bridgeNumberOf(call))?.bridgeAfterCall ?? "summary";
        if (after !== "record") await transcribeBridge(call, split, after === "summary" ? "await" : "skip", log);
      } finally {
        await prisma.call.update({ where: { id: callId }, data: { processedAt: new Date() } });
        done();
      }
    };
    void attempt(0).catch((err: unknown) => {
      done();
      log.warn({ err, callId }, "Bridge recording not processed");
    });
  };

  /** Each channel's speech segments transcribed, labelled by who is on that channel, merged by time, saved with the call. */
  const transcribeBridge = async (call: Prisma.CallGetPayload<object>, split: ReturnType<typeof splitWav>, learn: "await" | "skip", log: FastifyBaseLogger) => {
    if (!split || split.channels.length < 2) return log.warn({ callId: call.id }, "Bridge recording is not a two-channel WAV: not transcribed");
    const stt = await voice.providers.stt({ organizationId: call.organizationId, workspaceId: call.workspaceId, employeeId: call.employeeId }, "voice");
    if (!stt?.transcribe) return log.warn({ callId: call.id }, "No speech recognition that takes files: bridge call not transcribed");
    const version = await prisma.aiEmployeeVersion.findFirst({ where: { employeeId: call.employeeId, number: call.employeeVersion }, select: { language: true } });
    // Left is the call's first leg: the caller inbound, the salesperson outbound.
    const speakers: Turn["speaker"][] = call.direction === "INBOUND" ? ["CUSTOMER", "SALESPERSON"] : ["SALESPERSON", "CUSTOMER"];
    const turns: Turn[] = [];
    for (const [c, speaker] of speakers.entries()) {
      const samples = split.channels[c]!;
      for (const { startMs, endMs } of speechSegments(samples, split.sampleRate)) {
        const part = samples.subarray(Math.floor((startMs * split.sampleRate) / 1000), Math.ceil((endMs * split.sampleRate) / 1000));
        const text = (await stt.transcribe(monoWav(part, split.sampleRate), { mimeType: "audio/wav", language: version?.language ?? "en" })).trim();
        if (text) turns.push({ speaker, text, offsetMs: startMs });
      }
    }
    turns.sort((a, b) => a.offsetMs - b.offsetMs);
    await saveReport(call, { summary: "", turns }, log, learn);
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
      if (admitted.call.mode === "bridge") return bridgeInbound(telephony, connectionId, admitted, req.log);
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

    // Click-to-call: the salesperson answered; dial the lead.
    both("/bridge-answer", async (req, reply) => {
      const { telephony, params, connectionId } = await verified(req);
      reply.type(telephony.markupType ?? "text/xml");
      const { callId } = z.object({ callId: z.string().min(1) }).parse(req.query);
      const call = await prisma.call.findFirst({ where: { id: callId, provider: telephony.name, connectionId, direction: "OUTBOUND", mode: "bridge" } });
      const transfer = call && (await prisma.callTransfer.findFirst({ where: { callId: call.id, status: "INITIATED" }, orderBy: { createdAt: "desc" } }));
      if (!call || !transfer || ENDED_STATUSES.includes(call.status) || !telephony.bridgeMarkup) return telephony.sayAndHangUp("Goodbye.");
      const providerCallId = telephony.inboundOf?.(params).providerCallId;
      if (!call.providerCallId && providerCallId) await prisma.call.update({ where: { id: call.id }, data: { providerCallId } });
      return bridgeAnswer(telephony, connectionId, call, transfer);
    });

    // What the dialed person hears before the two are connected (the whisper).
    both("/notice", async (req, reply) => {
      const { telephony, connectionId } = await verified(req);
      reply.type(telephony.markupType ?? "text/xml");
      const { callId } = z.object({ callId: z.string().min(1) }).parse(req.query);
      const call = await prisma.call.findFirst({ where: { id: callId, provider: telephony.name, connectionId, mode: "bridge" } });
      return telephony.whisperMarkup?.(call ? await noticeFor(call) : recordingNotice("en")) ?? "";
    });

    // A bridge call's two-channel recording is ready.
    both("/recording", async (req, reply) => {
      const { telephony, params, connectionId } = await verified(req);
      const { callId } = z.object({ callId: z.string().min(1) }).parse(req.query);
      const call = await prisma.call.findFirst({ where: { id: callId, provider: telephony.name, connectionId, mode: "bridge" }, select: { id: true } });
      const recording = telephony.bridgeRecordingOf?.(params);
      if (call && recording) processBridgeRecording(telephony, call.id, recording.url, req.log);
      return reply.code(204).send();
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
      // Exotel sends a bridge call's recording with its status.
      const bridged = call?.mode === "bridge" && telephony.bridgeRecordingOf?.(params);
      if (call && bridged) processBridgeRecording(telephony, call.id, bridged.url, req.log);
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
      const { telephony, params, connectionId } = await verified(req);
      reply.type(telephony.markupType ?? "text/xml");
      const { transferId } = z.object({ transferId: z.string().min(1) }).parse(req.query);
      const result = (telephony.dialResultOf ?? dialResultOf)(params);
      // Not the end of the dial yet (Vonage reports each state): nothing changes and nothing is said.
      if (!result) return reply.code(204).send();
      const { status, talkSec } = result;
      const now = new Date();
      const attempt = await prisma.callTransfer.findUnique({ where: { id: transferId }, include: { call: true } });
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
      // A bridge leg nobody took: the number's fallback inbound, a short goodbye to the salesperson outbound.
      const call = attempt?.call;
      if (call?.mode === "bridge" && call.provider === telephony.name && (call.connectionId ?? null) === connectionId) {
        if (call.direction === "OUTBOUND") return telephony.sayAndHangUp(LEAD_UNANSWERED);
        const version = await liveVersion(call.employeeId, call.from);
        const speech = version ? await speechFor({ organizationId: call.organizationId, workspaceId: call.workspaceId, employeeId: call.employeeId, workflowId: null }) : null;
        return runFallback(telephony, connectionId, call, { aiReady: !!speech?.stt?.open && !!speech.tts, log: req.log });
      }
      return telephony.sayAndHangUp(TRANSFER_UNANSWERED);
    });

    // Exotel inbound bridge: a Connect applet's Programmable Connect dynamic URL (GET) asks whom to dial; we answer JSON.
    // unconfirmed against a live call: the query's field names (CallSid, CallFrom, CallTo).
    const connectTo = async (req: FastifyRequest, reply: FastifyReply) => {
      const v = ready();
      const { provider, connection = null } = providerParams.parse(req.params);
      const telephony = await providerOf(provider, connection);
      const params = z.record(z.string(), z.string()).parse(req.query ?? {});
      if (telephony.name !== "exotel" || !telephony.verifyWebhook({ url: v.publicUrl + req.url, params, rawBody: "", headers: req.headers })) throw httpError(403, "Invalid webhook signature");
      reply.type("application/json");
      const admitted = await admit(telephony, connection, params.CallSid ?? "", exotelNumber(params.CallFrom ?? params.From ?? ""), exotelNumber(params.CallTo ?? params.To ?? ""));
      if ("refused" in admitted || admitted.call.mode !== "bridge") return JSON.stringify({ destination: { numbers: [] } });
      return bridgeInbound(telephony, connection, admitted, req.log);
    };
    hooks.get("/voice/:provider/connect-to", connectTo);
    hooks.get("/voice/:provider/c/:connection/connect-to", connectTo);
  });

  // A bridge call's recording for the owner's system: the signed link call.completed carries (no session).
  app.get("/voice/recordings/:callId", async (req, reply) => {
    const { callId } = z.object({ callId: z.string().min(1) }).parse(req.params);
    const { exp, sig } = z.object({ exp: z.coerce.number().int(), sig: z.string().min(1).max(128) }).parse(req.query);
    const { secret } = ready();
    if (!recordingLinkValid(secret, callId, exp, sig)) throw httpError(403, "This recording link is not valid or has expired");
    const recording = await prisma.callRecording.findUnique({ where: { callId } });
    if (!recording) throw httpError(404, "This call has no recording");
    return sendRecording(reply, recording, callId);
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
          // Exotel can leave "to" empty (its call log shows no TO): an account with one number can only mean that one.
          let to = event.to ?? "";
          if (!to) {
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

  /** Plays a stored recording: our own mu-law as WAV, a provider's file as stored. Never cached (personal data). */
  const sendRecording = async (reply: FastifyReply, recording: Prisma.CallRecordingGetPayload<object>, callId: string) => {
    const audio =
      recording.content ??
      (recording.storageConnectionId && recording.storageKey
        ? await (await voice.providers.storageById(recording.organizationId, recording.storageConnectionId)).get(recording.storageKey)
        : null);
    if (!audio) throw httpError(404, "This call has no recording");
    const ours = recording.contentType === "audio/basic";
    const contentType = ours ? "audio/wav" : recording.contentType;
    return reply
      .header("content-type", contentType)
      .header("cache-control", "private, no-store")
      .header("content-disposition", `inline; filename="call-${callId}.${extensionOf(contentType)}"`)
      .send(ours ? wavFromMuLaw(Buffer.from(audio)) : Buffer.from(audio));
  };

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
    const health = await healthOf(scope.organizationId, numbers.map((n) => n.number));
    return Promise.all(numbers.map(async (n) => ({ ...toNumber(n, n.via === "sip" ? await sipUrlsOf(n) : undefined), health: health.get(n.number)! })));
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

  /** A new routing secret, sealed for storage; the plain one is shown once. */
  const newRoutingSecret = () => {
    if (!voice.credentialsKey) throw httpError(503, "Routing webhooks need AI_CREDENTIALS_KEY on the server");
    const secret = newWebhookSecret();
    return { secret, sealed: sealKey(secret, voice.credentialsKey) };
  };

  // What callers hear first, and how the number routes calls (AI employee, or bridged to a person). Calls already
  // ringing keep what they started with. Turning the bridge on makes a routing secret, shown in this answer only.
  app.patch("/workspaces/:workspaceId/phone-numbers/:numberId", async (req): Promise<PhoneNumberInfo> => {
    const { workspaceId, numberId } = numberParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const body = updatePhoneNumberSchema.parse(req.body);
    const number = await prisma.phoneNumber.findFirst({ where: { id: numberId, ...within(scope) } });
    if (!number) throw httpError(404, "Phone number not found");
    if (body.routingUrl) await assertPublicBaseUrl(body.routingUrl);
    const routing = body.routing ?? number.routing;
    const routingUrl = body.routingUrl === undefined ? number.routingUrl : body.routingUrl;
    if (routing === "bridge") {
      if (!routingUrl) throw httpError(400, "Add the routing webhook URL before bridging calls");
      const telephony = await providerOf(number.provider, number.connectionId);
      if (!telephony.bridgeMarkup) throw httpError(409, NO_BRIDGE(telephony.name));
    }
    const fresh = routing === "bridge" && !number.routingSecretSealed ? newRoutingSecret() : null;
    const updated = await prisma.phoneNumber.update({
      where: { id: number.id },
      data: {
        ...(body.greeting !== undefined && { greeting: body.greeting ?? DEFAULT_INBOUND_GREETING }),
        routing,
        routingUrl,
        ...(body.bridgeFallback && { bridgeFallback: body.bridgeFallback }),
        ...(body.bridgeAfterCall && { bridgeAfterCall: body.bridgeAfterCall }),
        ...(fresh && { routingSecretSealed: fresh.sealed }),
      },
    });
    return { ...toNumber(updated, updated.via === "sip" ? await sipUrlsOf(updated) : undefined), ...(fresh && { routingSecret: fresh.secret }) };
  });

  // A new routing secret (the old one stops working at once); shown in this answer only.
  app.post("/workspaces/:workspaceId/phone-numbers/:numberId/routing-secret", async (req): Promise<{ secret: string }> => {
    const { workspaceId, numberId } = numberParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const number = await prisma.phoneNumber.findFirst({ where: { id: numberId, ...within(scope) }, select: { id: true } });
    if (!number) throw httpError(404, "Phone number not found");
    const { secret, sealed } = newRoutingSecret();
    await prisma.phoneNumber.update({ where: { id: number.id }, data: { routingSecretSealed: sealed } });
    return { secret };
  });

  // Sends the routing webhook a sample call and says what it answered, and how fast.
  app.post("/workspaces/:workspaceId/phone-numbers/:numberId/routing-test", async (req): Promise<RoutingOutcome & { to?: string; salespersonId?: string | null }> => {
    const { workspaceId, numberId } = numberParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const number = await prisma.phoneNumber.findFirst({ where: { id: numberId, ...within(scope) } });
    if (!number) throw httpError(404, "Phone number not found");
    if (!number.routingUrl || !number.routingSecretSealed || !voice.credentialsKey) throw httpError(400, "Set up the routing webhook first");
    const answer = await askRouting({
      url: number.routingUrl,
      secret: openKey(number.routingSecretSealed, voice.credentialsKey),
      fetch: voice.routingFetch ?? safeFetch,
      body: { event: "call.routing", test: true, callId: "test", from: "+910000000000", to: number.number, customer: null },
    });
    return answer.outcome === "bridge"
      ? { outcome: "bridge", latencyMs: answer.latencyMs, status: answer.status, to: answer.to, salespersonId: answer.salespersonId }
      : { outcome: answer.outcome, latencyMs: answer.latencyMs, ...(answer.status !== undefined && { status: answer.status }) };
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
  /** Phase B: a call's own post-call options name a known language and only the employee's destinations. */
  const checkPostCall = async (scope: Tenant, employeeId: string, postCall: PlaceCall["postCall"]) => {
    if (postCall?.language && !(postCall.language in LANGUAGES))
      throw Object.assign(httpError(400, "Unknown language"), { issues: [{ path: "postCall.language", message: "Use one of the employee languages" }] });
    const ids = [...new Set(postCall?.destinationIds ?? [])];
    if (ids.length > 0 && (await prisma.callDestination.count({ where: { id: { in: ids }, employeeId, ...within(scope) } })) !== ids.length)
      throw Object.assign(httpError(400, "Unknown destination"), { issues: [{ path: "postCall.destinationIds", message: "Each destination must belong to this call's employee" }] });
  };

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
    await checkPostCall(scope, id, body.postCall);
    const version = await liveVersion(id, body.to);
    if (!version) throw httpError(409, "Publish this employee and make sure it is active before it makes calls");
    const mine = { employeeId: id, ...within(scope), ...(body.phoneNumberId && { id: body.phoneNumberId }) };
    // The default is the oldest number that may call; unverified SIP numbers only when nothing else exists (then they are refused below).
    const from =
      (!body.phoneNumberId && (await prisma.phoneNumber.findFirst({ where: { ...mine, OR: [{ via: "account" }, { verifiedAt: { not: null } }] }, orderBy: { createdAt: "asc" } }))) ||
      (await prisma.phoneNumber.findFirst({ where: mine, orderBy: { createdAt: "asc" } }));
    if (!from) throw httpError(400, "Give this employee a phone number before it makes calls");
    if (from.via === "sip" && !from.verifiedAt) throw httpError(409, REFUSE_UNVERIFIED);
    await assertConsent(scope.organizationId, from.number, body.to);
    const v = ready();
    const telephony = await providerOf(from.provider, from.connectionId);
    const urls = v.urls(telephony, from.connectionId);
    // A delegated provider's own agent talks: no speech providers needed.
    const speech = telephony.delegated ? null : await speechFor({ ...within(scope), employeeId: id, workflowId: scope.workflowId ?? null });
    if (speech && (!speech.stt?.open || !speech.tts))
      throw httpError(503, "No live speech recognition or speech synthesis is configured: connect them in Settings, or in the server's .env");
    if (await suspended(scope.organizationId)) throw httpError(409, SUSPENDED_MESSAGE);
    await roomForCall(scope.organizationId);

    const customerId = await ai.memory(scope).identify(scope, body.to);
    // A lead's details are remembered on the customer, so our own runtime recalls them on this call (and the inbox shows the name).
    // Other keys (a call list's extra sheet columns) are kept as lead facts under their own name.
    const lead = Object.entries(body.context ?? {}).flatMap(([key, value]) => {
      const [category, fact] = LEAD_FACTS[key] ?? ["lead", key];
      // A sheet cell is not trusted: no secrets, card numbers or government ids are remembered.
      return validFact({ category, key: fact, value }) ?? [];
    });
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
        ...(body.metadata && { metadata: body.metadata as Prisma.InputJsonValue }),
        ...(body.postCall && { postCall: body.postCall as Prisma.InputJsonValue }),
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

  /**
   * Click-to-call (human bridge): rings the salesperson first from one of the workspace's numbers, then the lead. The
   * caller has authorized the tenant ids. No AI and no speech providers are used.
   */
  const placeBridgeCall = async (scope: Tenant & { createdBy: string | null }, body: BridgeCall) => {
    const from = await prisma.phoneNumber.findFirst({ where: { id: body.phoneNumberId, ...within(scope) } });
    if (!from) throw httpError(404, "Phone number not found");
    if (from.via === "sip" && !from.verifiedAt) throw httpError(409, REFUSE_UNVERIFIED);
    await assertConsent(scope.organizationId, from.number, body.lead);
    const v = ready();
    const telephony = await providerOf(from.provider, from.connectionId);
    if (!telephony.placeBridge || !telephony.bridgeMarkup) throw httpError(409, NO_BRIDGE(telephony.name));
    await checkPostCall(scope, from.employeeId, body.postCall);
    if (await suspended(scope.organizationId)) throw httpError(409, SUSPENDED_MESSAGE);
    await roomForCall(scope.organizationId);
    const urls = v.urls(telephony, from.connectionId);
    const customerId = await ai.memory(scope).identify(scope, body.lead);
    const version = await liveVersion(from.employeeId, body.lead);
    const { call, transfer } = await prisma.$transaction(async (tx) => {
      const call = await tx.call.create({
        data: {
          ...within(scope),
          employeeId: from.employeeId,
          employeeVersion: version?.number ?? (await latestVersionNumber(from.employeeId)),
          customerId,
          direction: "OUTBOUND",
          status: "QUEUED",
          from: from.number,
          to: body.lead,
          provider: telephony.name,
          connectionId: from.connectionId,
          greeting: "",
          mode: "bridge",
          createdBy: scope.createdBy,
          ...(body.metadata && { metadata: body.metadata as Prisma.InputJsonValue }),
          ...(body.postCall && { postCall: body.postCall as Prisma.InputJsonValue }),
          participants: {
            create: [
              { role: "CUSTOMER", phoneNumber: body.lead, customerId },
              { role: "SALESPERSON", phoneNumber: body.salesperson },
            ],
          },
        },
      });
      const transfer = await tx.callTransfer.create({ data: { ...within(scope), callId: call.id, to: body.lead, salespersonId: body.salespersonId ?? null } });
      return { call, transfer };
    });
    try {
      const { providerCallId } = await telephony.placeBridge({
        from: from.number,
        first: body.salesperson,
        then: body.lead,
        answerUrl: `${urls.bridgeAnswerUrl}?callId=${call.id}`,
        statusCallbackUrl: `${urls.statusUrl}?callId=${call.id}`,
        recordingUrl: `${urls.recordingUrl}?callId=${call.id}`,
        timeLimitSec: Math.round(voice.limits.maxCallMs / 1000) + 60,
      });
      return await prisma.call.update({ where: { id: call.id }, data: { providerCallId } });
    } catch (err) {
      const error = err instanceof Error ? err.message : "The call could not be placed";
      await prisma.$transaction([
        prisma.call.update({ where: { id: call.id }, data: { status: "FAILED", endedAt: new Date(), processedAt: new Date(), error } }),
        prisma.callTransfer.update({ where: { id: transfer.id }, data: { status: "FAILED", error, endedAt: new Date() } }),
      ]);
      throw telephonyError(err);
    }
  };

  app.post("/workspaces/:workspaceId/calls/bridge", async (req, reply): Promise<CallSummary> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const body = bridgeCallSchema.parse(req.body);
    const placed = await placeBridgeCall({ ...within(scope), createdBy: scope.userId }, body);
    reply.code(201);
    return toSummary(placed);
  });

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
    o: { version: "draft" | "published"; from: string; customerId: string | null; limit?: (tx: Prisma.TransactionClient) => Promise<void>; metadata?: Prisma.InputJsonObject },
  ) => {
    const v = ready();
    await employeeIn(scope, employeeId);
    if (await suspended(scope.organizationId)) throw httpError(409, SUSPENDED_MESSAGE);
    await roomForCall(scope.organizationId);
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
        metadata: o.metadata,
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
    const { limit, cursor, before, last, ...filters } = listCallsQuery.parse(req.query);
    const scope = await inWorkspace(member(req), workspaceId);
    // A cursor only continues the list it came from: same workspace and filters.
    const k = keysetQuery({ limit, cursor, before, last }, pagingContext(scope.workspaceId, JSON.stringify(filters)), "date", "createdAt");
    const calls = await prisma.call.findMany({
      where: { AND: [callsWhere(scope, filters), k.where] },
      include: { recording: { select: { id: true } } },
      orderBy: [{ createdAt: k.order }, { id: k.order }],
      take: k.take,
    });
    const { page, nextCursor, prevCursor } = k.page(calls, (c) => c.createdAt);
    const names = await namesFor(within(scope), page);
    return { data: page.map((c) => toSummary(c, names(c))), nextCursor, prevCursor };
  });

  // The filtered call log as CSV, newest first. Admins only: it holds numbers, names and summaries.
  // Cells that start like a formula are prefixed with ' so a spreadsheet shows them as text.
  // shortcut: newest 10,000 calls, no paging; stream when a workspace needs more
  app.get("/workspaces/:workspaceId/calls/export", async (req, reply) => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const filters = callFiltersQuery.parse(req.query);
    const scope = await inWorkspace(admin(req), workspaceId);
    const calls = await prisma.call.findMany({
      where: callsWhere(scope, filters),
      include: { recording: { select: { id: true } }, _count: { select: { transfers: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 10_000,
    });
    const names = await namesFor(within(scope), calls);
    const keys = [...new Set(calls.flatMap((c) => Object.keys((c.variables as object | null) ?? {})))].sort();
    const header = ["created_at", "direction", "status", "from", "to", "employee", "customer", "duration_sec", "lead_status", "sentiment", "transferred", "recorded", "summary", ...keys.map((k) => `var_${k}`)];
    const rows = calls.map((c) => {
      const n = names(c);
      const vars = (c.variables as Record<string, unknown> | null) ?? {};
      return [c.createdAt.toISOString(), c.direction, c.status, c.from, c.to, n.employeeName, n.customerName, c.durationSec, c.leadStatus, c.sentiment, c._count.transfers > 0, !!c.recording, c.summary, ...keys.map((k) => vars[k])];
    });
    void reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="calls.csv"').header("cache-control", "no-store");
    return toCsv([header, ...rows]);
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
        events: { orderBy: { offsetMs: "asc" }, select: { type: true, offsetMs: true, data: true } },
      },
    });
    if (!call) throw httpError(404, "Call not found");
    const events = call.events.map((e) => ({ type: e.type as CallEventType, offsetMs: e.offsetMs, data: (e.data as Record<string, unknown> | null) ?? null }));
    const [names, conversation, evaluation] = await Promise.all([
      namesFor(within(scope), [call]),
      call.conversationId ? prisma.customerConversation.findUnique({ where: { conversationId: call.conversationId }, select: { summary: true } }) : null,
      call.conversationId
        ? prisma.evaluation.findFirst({
            where: { conversationId: call.conversationId, ...within(scope), status: "COMPLETED", trigger: { not: "dataset" } },
            orderBy: { createdAt: "desc" },
            include: { results: { orderBy: { createdAt: "asc" }, include: { evaluatorVersion: { select: { name: true } } } } },
          })
        : null,
    ]);
    return {
      ...toSummary(call, names(call)),
      employeeVersion: call.employeeVersion,
      participants: call.participants.map((p) => ({ role: p.role, phoneNumber: p.phoneNumber, customerId: p.customerId, employeeId: p.employeeId })),
      transcript: call.transcript.map((t) => ({ speaker: t.speaker, text: t.text, offsetMs: t.offsetMs, interrupted: t.interrupted })),
      transfers: call.transfers.map(toTransferRecord),
      summary: call.summary || conversation?.summary || null,
      sentimentTrend: (call.sentimentTrend as CallDetail["sentimentTrend"]) ?? null,
      variables: (call.variables as CallDetail["variables"]) ?? null,
      analyzedAt: call.analyzedAt?.toISOString() ?? null,
      analysisError: call.analysisError,
      routing: (call.routing as RoutingOutcome | null) ?? null,
      metadata: (call.metadata as Record<string, unknown> | null) ?? null,
      recordingChannels: call.recording?.channels ?? null,
      events,
      latency: latencyOf(events),
      quality: evaluation && {
        evaluationId: evaluation.id,
        score: evaluation.score === null ? null : Math.round(evaluation.score),
        passed: evaluation.passed,
        results: evaluation.results.map((r) => ({ evaluator: r.evaluatorVersion.name, dimension: r.dimension, score: r.score, passed: r.passed, reason: r.reason })),
      },
    };
  });

  // The call's recording as a WAV file. Members listen; it may hold personal data, so it is never cached.
  app.get("/workspaces/:workspaceId/calls/:callId/recording", async (req, reply) => {
    const { workspaceId, callId } = callParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    const recording = await prisma.callRecording.findFirst({ where: { callId, ...within(scope) } });
    if (!recording) throw httpError(404, "This call has no recording");
    return sendRecording(reply, recording, callId);
  });

  // Admins delete a recording (the transcript stays).
  app.delete("/workspaces/:workspaceId/calls/:callId/recording", async (req, reply) => {
    const { workspaceId, callId } = callParams.parse(req.params);
    await deleteRecording(await inWorkspace(admin(req), workspaceId), callId);
    return reply.code(204).send();
  });

  /** Deletes a call's recording from storage, then its row. */
  const deleteRecording = async (scope: Tenant, callId: string) => {
    const recording = await prisma.callRecording.findFirst({ where: { callId, ...within(scope) } });
    if (!recording) throw httpError(404, "This call has no recording");
    if (recording.storageConnectionId && recording.storageKey) {
      const storage = await voice.providers.storageById(scope.organizationId, recording.storageConnectionId);
      await storage.delete(recording.storageKey);
    }
    await prisma.callRecording.delete({ where: { id: recording.id } });
  };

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

  return { placeCall, webCall, placeBridgeCall, deleteRecording };
}
